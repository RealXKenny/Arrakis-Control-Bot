import { ChannelType, PermissionFlagsBits, type Client, type Guild, type GuildBasedChannel } from "discord.js";

import { plainGuildName, planOrder, type OrderSlot } from "../../community/guild-roles/guildRoleStyle.js";

import type { GuildChatChannelsConfig } from "../../../infrastructure/config/guildChatChannels.js";
import type { GuildChatChannelStorage } from "../../../infrastructure/database/chat/GuildChatChannelRepository.js";
import type { GuildRoleStorage, ManagedGuildRole } from "../../../infrastructure/database/roles/GuildRoleRepository.js";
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
 *
 * Look: channels are named `🛡️・<guild>` and live in one category, either staff's (`GUILD_CHAT_CATEGORY_ID`) or one the
 * bot makes (`GUILD_CHAT_CATEGORY_NAME`, recorded in `bot_guild_layout`, made again only after Discord said it is
 * gone). Channels from before the category, which sit outside any category, are moved into it; a channel staff moved
 * to another category stays there. Inside the category the bot's channels are kept A–Z among the places they hold,
 * so channels staff add there keep theirs. The bot never moves or renames the category itself.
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
  /** Guild roles, and the category record in `bot_guild_layout` (its table comes from the roles initializer). */
  roles: Pick<GuildRoleStorage, "initialize" | "list" | "layout" | "saveLayout" | "forgetLayout">;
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
  /** Channels moved into the guild category (older channels made outside any category). */
  moved: number;
  /** Whether the channels were put back in A–Z order. */
  sorted: boolean;
}

/** Where a guild's chat goes in Discord, and who may write back from there. */
interface GuildChatRoute {
  guildId: string;
  channelId: string;
  gameGuildId: string;
  roleId: string;
}

const empty = (status: GuildChatPassResult["status"]): GuildChatPassResult => ({ status, created: 0, renamed: 0, deleted: 0, pending: 0, moved: 0, sorted: false });

/** Channel types Discord lists together inside a category (voice channels follow them in a group of their own). */
const TEXT_LIKE = new Set<ChannelType>([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia]);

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
    // Also with GUILD_ROLES off (GUILD_CHAT_CHANNELS=remove), the category record needs the layout table.
    await this.deps.roles.initialize();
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
        if (result.created || result.renamed || result.deleted || result.moved || result.sorted) {
          this.deps.log.info(`Guild chat channels: ${result.created} created, ${result.renamed} renamed, ${result.moved} moved to the category, ${result.deleted} removed${result.sorted ? ", sorted A–Z" : ""}${result.pending ? `, ${result.pending} left for the next pass` : ""}.`);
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
    const emoji = this.config.emoji;
    // The category only exists while there is a guild channel to hold; undefined means "no category this pass".
    const wantsCategory = plan.keep.length + plan.create.length > 0;
    const category = wantsCategory ? await this.ensureCategory(guild) : { id: undefined, wrote: false, pending: false };
    if (category.wrote) writes += 1;
    if (category.pending) result.pending += 1;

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
      const name = guildChatChannelName(role.name, emoji);
      if (category.id && existing.parentId === null) {
        // Made before the category existed: move it in, keeping its own permissions (never synced to the category).
        if (writes >= MAX_WRITES) { result.pending += 1; continue; }
        writes += 1;
        await existing.setParent(category.id, { lockPermissions: false, reason: REASON }).then(() => { result.moved += 1; }, () => { result.pending += 1; });
      }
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
      if (await this.createChannel(guild, role, category.id)) result.created += 1;
      else result.pending += 1;
    }

    if (category.id) {
      if (writes < MAX_WRITES) await this.sortChannels(guild, category.id, roles, result);
      else result.pending += 1;
    }
    return result;
  }

  /**
   * The category the channels go in: staff's when set, else the bot's own, made when missing. A recorded category
   * that cannot be read right now is not replaced (only Discord's 10003 means it is gone), and channels then stay where
   * they are for this pass.
   */
  private async ensureCategory(guild: Guild): Promise<{ id: string | undefined; wrote: boolean; pending: boolean }> {
    if (this.config.categoryId) return { id: this.config.categoryId, wrote: false, pending: false };
    const name = this.config.categoryName;
    if (!name) return { id: undefined, wrote: false, pending: false };
    const recorded = await this.deps.roles.layout(guild.id, "chat-category");
    if (recorded) {
      const existing = await this.fetchChannel(guild, recorded);
      if (existing === null) return { id: undefined, wrote: false, pending: true };
      if (existing !== "gone" && existing.type === ChannelType.GuildCategory) return { id: existing.id, wrote: false, pending: false };
      await this.deps.roles.forgetLayout(guild.id, "chat-category");
    }
    const botId = this.client.user?.id;
    if (!botId) return { id: undefined, wrote: false, pending: true };
    try {
      const created = await guild.channels.create({
        name,
        type: ChannelType.GuildCategory,
        reason: REASON,
        // Hidden from everyone: each channel inside opens itself to its own guild role. Discord hides a category with
        // no channel a member can see anyway, so this only keeps an empty category out of sight.
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
        ],
      });
      await this.deps.roles.saveLayout(guild.id, "chat-category", created.id);
      return { id: created.id, wrote: true, pending: false };
    } catch (error) {
      this.deps.log.warn(`Guild chat category could not be created: ${error instanceof Error ? error.message : String(error)}`);
      return { id: undefined, wrote: true, pending: true };
    }
  }

  /**
   * Puts the bot's channels in the category A–Z, in one `setPositions` call and only when the order is wrong. Only
   * the run of channels between the first and last misplaced one is sent, reusing their own position values, so
   * channels staff placed above or below keep theirs.
   */
  private async sortChannels(guild: Guild, categoryId: string, roles: readonly ManagedGuildRole[], result: GuildChatPassResult): Promise<void> {
    const roleName = new Map(roles.map((role) => [role.gameGuildId, role.name]));
    const managed = new Map<string, string>();
    for (const channel of await this.deps.storage.list(guild.id)) {
      const name = roleName.get(channel.gameGuildId);
      if (name) managed.set(channel.channelId, plainGuildName(name, this.config.emoji));
    }
    const current: OrderSlot[] = [...guild.channels.cache.values()]
      .filter((channel) => channel.parentId === categoryId && TEXT_LIKE.has(channel.type))
      .map((channel) => ({ id: channel.id, position: "rawPosition" in channel ? channel.rawPosition : 0 }))
      .sort((a, b) => a.position - b.position || a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const updates = planOrder(current, managed, null);
    if (!updates.length) return;
    try {
      await guild.channels.setPositions(updates.map((slot) => ({ channel: slot.id, position: slot.position })));
      result.sorted = true;
    } catch (error) {
      this.deps.log.warn(`Guild chat channels could not be sorted: ${error instanceof Error ? error.message : String(error)}`);
      result.pending += 1;
    }
  }

  private async removeAll(guild: Guild): Promise<GuildChatPassResult> {
    const result = empty("done");
    for (const channel of await this.deps.storage.list(guild.id)) {
      if (await this.deleteChannel(guild, channel.channelId)) {
        await this.deps.storage.forget(guild.id, channel.gameGuildId);
        result.deleted += 1;
      } else result.pending += 1;
    }
    // The bot's own category goes too, but only once it is empty: a channel staff put in it keeps it.
    const category = await this.deps.roles.layout(guild.id, "chat-category");
    if (category && !result.pending) {
      const inside = [...guild.channels.cache.values()].some((channel) => channel.parentId === category);
      if (inside) this.deps.log.info("Guild chat category kept: staff channels are still in it.");
      else if (await this.deleteChannel(guild, category)) await this.deps.roles.forgetLayout(guild.id, "chat-category");
      else result.pending += 1;
    }
    return result;
  }

  private async createChannel(guild: Guild, role: { gameGuildId: string; roleId: string; name: string }, parent: string | undefined): Promise<boolean> {
    const botId = this.client.user?.id;
    if (!botId) return false;
    let created: GuildBasedChannel;
    try {
      created = await guild.channels.create({
        name: guildChatChannelName(role.name, this.config.emoji),
        type: ChannelType.GuildText,
        parent,
        topic: `In-game guild chat for ${plainGuildName(role.name, this.config.emoji).slice(0, 900)}. Only members of the guild can see this channel.`,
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
