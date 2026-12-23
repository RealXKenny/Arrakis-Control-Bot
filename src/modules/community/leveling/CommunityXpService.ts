import { PermissionFlagsBits, type Client, type Guild, type GuildMember, type Role } from "discord.js";

import type { Boost, CommunityXpStorage, LevelRoleEntry } from "../../../infrastructure/database/leveling/CommunityXpRepository.js";
import type { CommunityXpSettings } from "../../../infrastructure/http/dashboard/DashboardCommunityXpClient.js";
import { levelForXp } from "./levelProgress.js";
import { allMembers } from "../../../shared/discord/allMembers.js";

export interface CommunityXpSource {
  read(): Promise<CommunityXpSettings | null>;
}

export interface CommunityXpOptions {
  /** The community server the dashboard's settings belong to. */
  guildId: string;
  announcementChannelId?: string;
  /** The tier roles from the environment, which staff-set level roles never touch. */
  reservedRoleIds: readonly string[];
}

/** Permissions a level must never hand out, whatever the dashboard says. */
const DANGEROUS = [
  PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers, PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
];

/**
 * Staff-set double XP boosts and level roles (#88). The dashboard's list is copied into PostgreSQL, so an outage
 * changes nothing; the leveling service's minute timer runs `tick`. Only the shard holding the server acts.
 */
export class CommunityXpService {
  private boosts: Boost[] = [];
  private roles: LevelRoleEntry[] = [];
  private running = false;

  public constructor(
    private readonly client: Client,
    private readonly storage: CommunityXpStorage,
    private readonly source: CommunityXpSource | undefined,
    private readonly options: CommunityXpOptions,
    private readonly reportError: (message: string, error: unknown) => void = () => undefined,
  ) {}

  public async initialize(): Promise<void> {
    await this.storage.initialize();
    [this.boosts, this.roles] = await Promise.all([this.storage.boosts(this.options.guildId), this.storage.levelRoles(this.options.guildId)]);
  }

  public boostActive(guildId: string, now: number): boolean {
    return guildId === this.options.guildId && this.boosts.some((boost) => boost.startsAt <= now && boost.endsAt > now);
  }

  public async tick(now = Date.now()): Promise<void> {
    const guild = this.client.guilds.cache.get(this.options.guildId);
    if (!guild || this.running) return;
    this.running = true;
    try {
      await this.sync(guild, now);
      await this.announce(guild, now);
    } catch (error: unknown) {
      this.reportError("Unable to update XP boosts and level roles.", error);
    } finally {
      this.running = false;
    }
  }

  /** Gives the roles for every level the member has reached and takes back the ones above it. */
  public async syncRoles(member: GuildMember, level: number): Promise<void> {
    if (member.guild.id === this.options.guildId) await this.applyRoles(member, level, this.roles, []);
  }

  private async sync(guild: Guild, now: number): Promise<void> {
    const settings = await this.source?.read().catch((error: unknown) => {
      this.reportError("Unable to read XP boosts and level roles from the dashboard.", error);
      return null;
    });
    if (!settings) return;
    await this.storage.saveBoosts(guild.id, settings.boosts, now);
    this.boosts = await this.storage.boosts(guild.id);

    const next = [...settings.levelRoles].sort((a, b) => a.level - b.level);
    const key = (roles: readonly LevelRoleEntry[]) => roles.map((entry) => `${entry.level}:${entry.roleId}`).sort().join();
    if (key(next) === key(this.roles)) return;
    const retired = this.roles.map((entry) => entry.roleId).filter((id) => !next.some((entry) => entry.roleId === id));
    // Members who are not talking right now get the change too.
    const members = await allMembers(guild);
    for (const { userId, xp } of await this.storage.memberXp(guild.id)) {
      const member = members.get(userId);
      if (member) await this.applyRoles(member, levelForXp(xp), next, retired);
    }
    await this.storage.saveLevelRoles(guild.id, next);
    this.roles = next;
  }

  private async applyRoles(member: GuildMember, level: number, entries: readonly LevelRoleEntry[], retired: readonly string[]): Promise<void> {
    const usable = (id: string): Role | undefined => {
      if (this.options.reservedRoleIds.includes(id) || id === member.guild.id) return undefined;
      const role = member.guild.roles.cache.get(id);
      return role && role.editable && !role.managed && !DANGEROUS.some((flag) => role.permissions.has(flag)) ? role : undefined;
    };
    const earned = entries.filter((entry) => level >= entry.level).map((entry) => usable(entry.roleId));
    const lost = [...retired, ...entries.filter((entry) => level < entry.level).map((entry) => entry.roleId)].map(usable);
    const add = earned.filter((role): role is Role => Boolean(role && !member.roles.cache.has(role.id)));
    const remove = lost.filter((role): role is Role => Boolean(role && member.roles.cache.has(role.id)));
    try {
      if (remove.length) await member.roles.remove(remove, "Community level role updated");
      if (add.length) await member.roles.add(add, `Reached community level ${level}`);
    } catch (error: unknown) {
      this.reportError(`Unable to update level roles for member ${member.id}.`, error);
    }
  }

  private async announce(guild: Guild, now: number): Promise<void> {
    const channel = this.options.announcementChannelId ? guild.channels.cache.get(this.options.announcementChannelId) : undefined;
    // Without a channel the claims stay open, so setting one up during a boost still announces it.
    if (!channel?.isSendable()) return;
    for (const boost of await this.storage.claimStarted(guild.id, now)) {
      await channel.send({ content: `✨ **Double XP has started!** It ends <t:${Math.floor(boost.endsAt / 1000)}:R>.`, allowedMentions: { parse: [] } });
    }
    const ended = await this.storage.claimEnded(guild.id, now);
    for (let index = 0; index < ended.length; index += 1) {
      await channel.send({ content: "Double XP has ended. Thanks for joining in!", allowedMentions: { parse: [] } });
    }
  }
}
