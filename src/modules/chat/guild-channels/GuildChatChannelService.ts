import { ChannelType, PermissionFlagsBits, type Client, type Guild, type GuildBasedChannel } from "discord.js";

import type { GuildChatChannelsConfig } from "../../../infrastructure/config/guildChatChannels.js";
import type { GuildChatChannelStorage } from "../../../infrastructure/database/chat/GuildChatChannelRepository.js";
import type { GuildRoleStorage } from "../../../infrastructure/database/roles/GuildRoleRepository.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { guildChatChannelName, planGuildChatChannels } from "./guildChatChannelPlan.js";

/**
 * Guild chat channels (#81): one private text channel per in-game guild that has a guild role (#70), visible only to
 * that role (members whose linked character is in the guild) and the bot. The chat bridge relays the guild's game
 * chat into it and members' messages back to the guild chat.
 *
 * Shard 0 creates, renames and deletes channels every `REFRESH_MS`, right after start and on demand; every shard
 * reloads the channel list on the same timer, so the bridge on any shard finds the right channel. Only channels
 * recorded in `bot_guild_chat_channels` are ever renamed or deleted, a channel is recreated only after Discord said
 * it is gone (10003), and Discord writes are capped per pass.
 */
const REFRESH_MS = 5 * 60_000;
const MAX_CREATES = 5;
const MAX_WRITES = 10;
const REASON = "Guild chat channels: in-game guild chat";
const UNKNOWN_CHANNEL = 10003;

/** Text and history for the guild; the bot also manages the channel's webhook for relayed lines. */
const MEMBER_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];
const BOT_PERMISSIONS = [...MEMBER_PERMISSIONS, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.EmbedLinks];

interface GuildChatChannelDeps {
  storage: GuildChatChannelStorage;
  roles: Pick<GuildRoleStorage, "list">;
  log: { info(message: string): void; warn(message: string): void };
  /** Called when the guilds with a channel change (and once they are first loaded), so the bridge listens to them. */
  onChange?: () => void;
}

interface GuildChatPassResult {
  status: "done" | "off" | "busy" | "no-permission";
  created: number;
  renamed: number;
  deleted: number;
  pending: number;
}

/** Where a guild's chat goes in Discord, and who may write back from there. */
interface GuildChatRoute {
  guildId: string;
  channelId: string;
  gameGuildId: string;
  roleId: string;
}

const empty = (status: GuildChatPassResult["status"]): GuildChatPassResult => ({ status, created: 0, renamed: 0, deleted: 0, pending: 0 });

function discordCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? (error as { code: unknown }).code : undefined;
}

class GuildChatChannelService {
  private byGameGuild = new Map<string, GuildChatRoute>();
  private byChannel = new Map<string, GuildChatRoute>();
  private timer: NodeJS.Timeout | undefined;
  private readonly busy = new Set<string>();

  public constructor(private readonly client: Client, public readonly config: GuildChatChannelsConfig, private readonly deps: GuildChatChannelDeps) {}

  public async initialize(): Promise<void> {
    await this.deps.storage.initialize();
  }

  public start(): void {
    if (this.config.mode === "off" || this.timer) return;
    const tick = () => void this.tick().catch((error: unknown) => this.deps.log.warn(`Guild chat channels pass failed: ${error instanceof Error ? error.message : String(error)}`));
    tick();
    if (this.config.mode === "on") {
      this.timer = setInterval(tick, REFRESH_MS);
      this.timer.unref?.();
    }
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Game guild IDs with a channel on this shard, for the bridge's guild chat listener. */
  public gameGuildIds(): string[] {
    return this.config.mode === "on" ? [...this.byGameGuild.keys()] : [];
  }

  /** The Discord channel for a game guild's chat, when it has one. */
  public routeForGameGuild(gameGuildId: string): GuildChatRoute | undefined {
    return this.config.mode === "on" ? this.byGameGuild.get(gameGuildId) : undefined;
  }

  /** The game guild a Discord channel belongs to, when it is a guild chat channel. */
  public routeForChannel(channelId: string): GuildChatRoute | undefined {
    return this.config.mode === "on" ? this.byChannel.get(channelId) : undefined;
  }

  private async tick(): Promise<void> {
    for (const guild of this.client.guilds.cache.values()) {
      if (isPrimaryShard()) {
        const result = await this.run(guild);
        if (result.created || result.renamed || result.deleted) {
          this.deps.log.info(`Guild chat channels: ${result.created} created, ${result.renamed} renamed, ${result.deleted} removed${result.pending ? `, ${result.pending} left for the next pass` : ""}.`);
        }
      } else {
        await this.reload(guild.id);
      }
    }
  }

  /** One pass for one server; public for tests and on-demand runs. */
  public async run(guild: Guild): Promise<GuildChatPassResult> {
    if (this.config.mode === "off") return empty("off");
    if (this.busy.has(guild.id)) return empty("busy");
    this.busy.add(guild.id);
    try {
      const me = guild.members.me;
      if (me && !me.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
        this.deps.log.warn("Guild chat channels need the Manage Channels and Manage Roles permissions.");
        return empty("no-permission");
      }
      const result = this.config.mode === "remove" ? await this.removeAll(guild) : await this.sync(guild);
      return { ...result, status: "done" };
    } finally {
      await this.reload(guild.id).catch((error: unknown) => this.deps.log.warn(`Guild chat channels could not be reloaded: ${error instanceof Error ? error.message : String(error)}`));
      this.busy.delete(guild.id);
    }
  }

  private async sync(guild: Guild): Promise<GuildChatPassResult> {
    const result = empty("done");
    const [roles, channels] = await Promise.all([this.deps.roles.list(guild.id), this.deps.storage.list(guild.id)]);
    const plan = planGuildChatChannels(roles, channels, (roleId) => guild.roles.cache.has(roleId));
    let writes = 0;

    for (const channel of plan.remove) {
      if (writes >= MAX_WRITES) { result.pending += 1; continue; }
      writes += 1;
      if (await this.deleteChannel(guild, channel.channelId)) {
        await this.deps.storage.forget(guild.id, channel.gameGuildId);
        result.deleted += 1;
      } else result.pending += 1;
    }

    for (const { channel, role } of plan.keep) {
      const existing = await this.fetchChannel(guild, channel.channelId);
      if (existing === "gone") {
        // Deleted by hand: forget it, and the create step below makes a new one (on this or the next pass).
        await this.deps.storage.forget(guild.id, channel.gameGuildId);
        plan.create.push(role);
        continue;
      }
      if (!existing || existing.type !== ChannelType.GuildText) continue;
      const name = guildChatChannelName(role.name);
      if (existing.name !== name) {
        if (writes >= MAX_WRITES) { result.pending += 1; continue; }
        writes += 1;
        await existing.setName(name, REASON).then(() => { result.renamed += 1; }, () => { result.pending += 1; });
      }
      if (!existing.permissionOverwrites.cache.has(role.roleId)) {
        // The guild's role was recreated with a new ID: give the new role the channel.
        if (writes >= MAX_WRITES) { result.pending += 1; continue; }
        writes += 1;
        await existing.permissionOverwrites.edit(role.roleId, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }, { reason: REASON }).catch(() => { result.pending += 1; });
      }
    }

    let creates = 0;
    for (const role of plan.create) {
      if (creates >= MAX_CREATES || writes >= MAX_WRITES) { result.pending += 1; continue; }
      creates += 1;
      writes += 1;
      if (await this.createChannel(guild, role)) result.created += 1;
      else result.pending += 1;
    }
    return result;
  }

  private async removeAll(guild: Guild): Promise<GuildChatPassResult> {
    const result = empty("done");
    for (const channel of await this.deps.storage.list(guild.id)) {
      if (await this.deleteChannel(guild, channel.channelId)) {
        await this.deps.storage.forget(guild.id, channel.gameGuildId);
        result.deleted += 1;
      } else result.pending += 1;
    }
    return result;
  }

  private async createChannel(guild: Guild, role: { gameGuildId: string; roleId: string; name: string }): Promise<boolean> {
    const botId = this.client.user?.id;
    if (!botId) return false;
    let created: GuildBasedChannel;
    try {
      created = await guild.channels.create({
        name: guildChatChannelName(role.name),
        type: ChannelType.GuildText,
        parent: this.config.categoryId,
        topic: `In-game guild chat for ${role.name.slice(0, 900)}. Only members of the guild can see this channel.`,
        reason: REASON,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: role.roleId, allow: MEMBER_PERMISSIONS },
          { id: botId, allow: BOT_PERMISSIONS },
        ],
      });
    } catch (error) {
      this.deps.log.warn(`Guild chat channel for ${role.name} could not be created: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
    // Saved after Discord accepted it; a channel that can't be recorded is removed again, so nothing is left unowned.
    const saved = await this.deps.storage.save(guild.id, { gameGuildId: role.gameGuildId, channelId: created.id }).catch(() => false);
    if (!saved) await created.delete(REASON).catch(() => undefined);
    return saved;
  }

  /** True when the channel is gone afterwards (deleted now, or already). */
  private async deleteChannel(guild: Guild, channelId: string): Promise<boolean> {
    const existing = await this.fetchChannel(guild, channelId);
    if (existing === "gone") return true;
    if (!existing) return false;
    return existing.delete(REASON).then(() => true, (error: unknown) => discordCode(error) === UNKNOWN_CHANNEL);
  }

  /** The channel, "gone" only when Discord says it doesn't exist, or null when it couldn't be read. */
  private async fetchChannel(guild: Guild, channelId: string): Promise<GuildBasedChannel | "gone" | null> {
    try {
      return (await guild.channels.fetch(channelId, { force: true })) ?? "gone";
    } catch (error) {
      return discordCode(error) === UNKNOWN_CHANNEL ? "gone" : null;
    }
  }

  private async reload(guildId: string): Promise<void> {
    const [roles, channels] = await Promise.all([this.deps.roles.list(guildId), this.deps.storage.list(guildId)]);
    const roleByGuild = new Map(roles.map((role) => [role.gameGuildId, role.roleId]));
    const byGameGuild = new Map([...this.byGameGuild].filter(([, route]) => route.guildId !== guildId));
    const byChannel = new Map([...this.byChannel].filter(([, route]) => route.guildId !== guildId));
    for (const channel of channels) {
      const roleId = roleByGuild.get(channel.gameGuildId);
      if (!roleId) continue;
      const route = { guildId, channelId: channel.channelId, gameGuildId: channel.gameGuildId, roleId };
      byGameGuild.set(channel.gameGuildId, route);
      byChannel.set(channel.channelId, route);
    }
    const changed = [...byGameGuild.keys()].sort().join() !== [...this.byGameGuild.keys()].sort().join();
    this.byGameGuild = byGameGuild;
    this.byChannel = byChannel;
    // The bridge re-binds its guild chat listener whenever the set of guilds with a channel changes (also on start).
    if (changed) this.deps.onChange?.();
  }
}

export { GuildChatChannelService, type GuildChatPassResult, type GuildChatRoute };
