import { ChannelType, GuildFeature, type Guild, type GuildMember } from "discord.js";

import type { HeldMember, RaidModeStorage, RaidState } from "../../../infrastructure/database/moderation/RaidModeRepository.js";
import { buildRaidEnded, buildRaidStatus, type RaidCard } from "./raidPanel.js";
import { RAID_HOLD_TIMEOUT_MS, isOwnTimeout, planSlowmode, restoreAction, type SlowmodeCandidate } from "./raidPolicy.js";

const REASON = "Raid mode";
/** The status card is edited at most this often while members are being held. */
const STATUS_REFRESH_MS = 10_000;


/** One channel as raid mode sees it. */
interface RaidChannelHandle extends SlowmodeCandidate {
  setSlowmode(seconds: number, reason: string): Promise<void>;
}

/** One member as raid mode sees it. */
interface RaidMemberHandle {
  id: string;
  bot: boolean;
  /** Discord's membership screening is still open; such members get the verified role once they accept. */
  pending: boolean;
  hasRole(roleId: string): boolean;
  timeoutUntil: number | null;
  moderatable: boolean;
  kickable: boolean;
  addRole(roleId: string, reason: string): Promise<void>;
  setTimeoutUntil(until: Date | null, reason: string): Promise<void>;
  kick(reason: string): Promise<void>;
}

/** The parts of a Discord server raid mode changes, behind a small interface so the rules can be tested. */
interface RaidGuildHandle {
  id: string;
  invitesDisabled(): boolean;
  setInvitesDisabled(disabled: boolean, reason: string): Promise<void>;
  channels(): Promise<RaidChannelHandle[]>;
  channel(id: string): Promise<RaidChannelHandle | null>;
  member(id: string): Promise<RaidMemberHandle | null>;
  /** Sends or edits the status card; returns the message id, or null when the channel can't be used. */
  postStatus(channelId: string, messageId: string | null, payload: RaidCard): Promise<string | null>;
}

interface RaidLog {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

interface StartOptions {
  startedBy: string;
  slowmodeSeconds: number;
  pauseInvites: boolean;
  holdJoins: boolean;
  reviewChannelId: string | null;
  /** The verified role, when the server uses one; held members then simply don't get it. */
  verifiedRoleId: string | undefined;
}

type InviteOutcome = "paused" | "already-paused" | "not-asked" | "failed";

interface StartResult {
  kind: "started";
  state: RaidState;
  slowed: number;
  alreadySlow: number;
  notManageable: number;
  failed: string[];
  invites: InviteOutcome;
  /** False when a review channel was given but the card couldn't be posted there. */
  statusPosted: boolean;
  holdKind: HeldMember["kind"] | null;
}

interface EndResult {
  kind: "ended";
  restored: number;
  keptByStaff: string[];
  failed: Array<{ channelId: string; previousSeconds: number }>;
  invites: "reopened" | "left-closed" | "not-paused" | "failed";
  admitted: number;
  kicked: number;
  left: number;
  heldFailed: number;
  summary: string[];
}

type AdmitResult = "admitted" | "not-held" | "left" | "failed";

/**
 * Raid mode (#79). One staff command raises slowmode in text channels, pauses invites and holds new members for review;
 * one command ends it and puts back exactly what it changed. Everything it changes is written to PostgreSQL before the
 * Discord call, so ending it after a restart, or a second time after a crash, still restores the old values.
 *
 * Holding a member means withholding the verified role (`VERIFIED_MEMBER_ROLE_ID`) when the server uses one, else a
 * Discord timeout (`RAID_HOLD_TIMEOUT_MS`). Releasing a hold only lifts the timeout raid mode gave, never one staff set.
 *
 * Start, end and admit for one server run one at a time (process-local chain): the shard that holds a guild handles
 * every command and join for it, so no shared lock is needed.
 */
class RaidModeService {
  private readonly states = new Map<string, RaidState & { ending: boolean }>();
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly statusTimers = new Map<string, NodeJS.Timeout>();

  public constructor(private readonly storage: RaidModeStorage, private readonly log: RaidLog, private readonly now: () => number = Date.now) {}

  /** Creates the tables and loads every server that still has raid mode on, so joins are held from the first event. */
  public async initialize(): Promise<void> {
    await this.storage.initialize();
    for (const state of await this.storage.loadActive()) this.states.set(state.guildId, { ...state, ending: false });
    if (this.states.size) this.log.info(`Raid mode is still on in ${this.states.size} server${this.states.size === 1 ? "" : "s"}.`);
  }

  public stop(): void {
    for (const timer of this.statusTimers.values()) clearTimeout(timer);
    this.statusTimers.clear();
  }

  /** Raid mode as it is now, or null when it is off. */
  public status(guildId: string): RaidState | null {
    const state = this.states.get(guildId);
    return state && !state.ending ? state : null;
  }

  /** True while raid mode holds this member; auto-verification must skip them. */
  public isHeld(guildId: string, userId: string): boolean {
    return Boolean(this.states.get(guildId)?.held.some((member) => member.userId === userId));
  }

  public start(guild: RaidGuildHandle, options: StartOptions): Promise<StartResult | { kind: "already-on"; state: RaidState }> {
    return this.serialize(guild.id, () => this.startNow(guild, options));
  }

  public end(guild: RaidGuildHandle, endedBy: string, held: "admit" | "kick", verifiedRoleId: string | undefined): Promise<EndResult | { kind: "not-on" }> {
    return this.serialize(guild.id, () => this.endNow(guild, endedBy, held, verifiedRoleId));
  }

  public admit(guild: RaidGuildHandle, userId: string, verifiedRoleId: string | undefined): Promise<AdmitResult> {
    return this.serialize(guild.id, async () => {
      const state = this.states.get(guild.id);
      if (!state?.held.some((member) => member.userId === userId)) return "not-held";
      const result = await this.release(guild, state, userId, verifiedRoleId, "admit");
      this.scheduleStatus(guild);
      // `release` only kicks when asked to; an admit never answers "kicked".
      return result === "kicked" ? "failed" : result;
    });
  }

  /**
   * Holds a member who just joined. Returns false when raid mode is off, is ending, or does not hold joins: the
   * member is then verified as usual. A failed timeout is logged; the member stays on the review list either way.
   */
  public async holdJoin(guild: RaidGuildHandle, member: RaidMemberHandle, verifiedRoleId: string | undefined): Promise<boolean> {
    const state = this.states.get(guild.id);
    if (!state || state.ending || !state.holdJoins || member.bot) return false;
    if (state.held.some((held) => held.userId === member.id)) return true;
    const heldAt = new Date(this.now());
    let timeoutUntil: Date | null = null;
    if (!verifiedRoleId) {
      if (member.moderatable) {
        const until = new Date(heldAt.getTime() + RAID_HOLD_TIMEOUT_MS);
        try {
          await member.setTimeoutUntil(until, `${REASON}: held for review`);
          timeoutUntil = until;
        } catch (error: unknown) {
          this.log.warn(`Couldn't time out ${member.id} while raid mode holds new members.`, error);
        }
      } else {
        this.log.warn(`Raid mode can't hold ${member.id}: the bot can't time this member out. Check its role position and Moderate Members.`);
      }
    }
    const hold: HeldMember = { userId: member.id, heldAt, kind: verifiedRoleId ? "role" : "timeout", timeoutUntil };
    // Kept in memory first, so the verified role listener skips the member even if the database write is slow.
    state.held.push(hold);
    try {
      await this.storage.addHeld(guild.id, hold);
    } catch (error: unknown) {
      this.log.warn(`Couldn't save the raid mode hold for ${member.id}; it lasts until the bot restarts.`, error);
    }
    this.scheduleStatus(guild);
    return true;
  }

  private async startNow(guild: RaidGuildHandle, options: StartOptions): Promise<StartResult | { kind: "already-on"; state: RaidState }> {
    const existing = this.states.get(guild.id);
    if (existing && !existing.ending) return { kind: "already-on", state: existing };
    const inserted = await this.storage.start({ guildId: guild.id, startedBy: options.startedBy, slowmodeSeconds: options.slowmodeSeconds, holdJoins: options.holdJoins, reviewChannelId: options.reviewChannelId });
    if (!inserted) {
      // A row survived without being in memory (another start in a crash window): load it rather than overwrite it.
      const saved = (await this.storage.loadActive()).find((state) => state.guildId === guild.id);
      if (saved) {
        this.states.set(guild.id, { ...saved, ending: false });
        return { kind: "already-on", state: saved };
      }
    }
    const state: RaidState & { ending: boolean } = {
      guildId: guild.id, startedBy: options.startedBy, startedAt: new Date(this.now()), slowmodeSeconds: options.slowmodeSeconds,
      invitesPaused: false, holdJoins: options.holdJoins, reviewChannelId: options.reviewChannelId, statusMessageId: null, channels: [], held: [], ending: false,
    };
    this.states.set(guild.id, state);

    let invites: InviteOutcome = "not-asked";
    if (options.pauseInvites) {
      if (guild.invitesDisabled()) invites = "already-paused";
      else {
        // Saved before the Discord call: if the bot stops in between, ending raid mode still reopens invites.
        await this.storage.setInvitesPaused(guild.id, true);
        try {
          await guild.setInvitesDisabled(true, REASON);
          state.invitesPaused = true;
          invites = "paused";
        } catch (error: unknown) {
          await this.storage.setInvitesPaused(guild.id, false);
          this.log.warn("Raid mode couldn't pause invites. The bot needs Manage Server.", error);
          invites = "failed";
        }
      }
    }

    const channels = await guild.channels();
    const plan = planSlowmode(channels, options.slowmodeSeconds);
    const byId = new Map(channels.map((channel) => [channel.id, channel]));
    const failed: string[] = [];
    for (const change of plan.change) {
      const channel = byId.get(change.channelId);
      if (!channel) continue;
      // Saved first, for the same reason as invites; removed again when Discord refuses the change.
      await this.storage.addChannel(guild.id, change);
      try {
        await channel.setSlowmode(change.appliedSeconds, REASON);
        state.channels.push(change);
      } catch (error: unknown) {
        await this.storage.removeChannel(guild.id, change.channelId);
        failed.push(change.channelId);
        this.log.warn(`Raid mode couldn't set slowmode in ${change.channelId}.`, error);
      }
    }

    let statusPosted = true;
    if (state.reviewChannelId) statusPosted = await this.postStatus(guild, state);
    this.log.info(`Raid mode is on in ${guild.id}: ${state.channels.length} channels slowed, invites ${invites}, new members ${state.holdJoins ? "held" : "not held"}.`);
    return {
      kind: "started", state, slowed: state.channels.length, alreadySlow: plan.alreadySlow.length, notManageable: plan.notManageable.length, failed, invites, statusPosted,
      holdKind: state.holdJoins ? (options.verifiedRoleId ? "role" : "timeout") : null,
    };
  }

  private async endNow(guild: RaidGuildHandle, endedBy: string, heldAction: "admit" | "kick", verifiedRoleId: string | undefined): Promise<EndResult | { kind: "not-on" }> {
    const state = this.states.get(guild.id);
    if (!state) return { kind: "not-on" };
    // From here new members are verified as usual; the held list below is final.
    state.ending = true;
    const timer = this.statusTimers.get(guild.id);
    if (timer) clearTimeout(timer);
    this.statusTimers.delete(guild.id);

    const result: EndResult = { kind: "ended", restored: 0, keptByStaff: [], failed: [], invites: "not-paused", admitted: 0, kicked: 0, left: 0, heldFailed: 0, summary: [] };
    for (const entry of state.channels) {
      const channel = await guild.channel(entry.channelId).catch(() => null);
      if (!channel) continue; // Deleted during the raid: nothing to put back.
      const action = restoreAction(channel.slowmode, entry);
      if (action === "changed") { result.keptByStaff.push(entry.channelId); continue; }
      if (action === "already") { result.restored += 1; continue; }
      try {
        await channel.setSlowmode(entry.previousSeconds, `${REASON} ended`);
        result.restored += 1;
      } catch (error: unknown) {
        result.failed.push({ channelId: entry.channelId, previousSeconds: entry.previousSeconds });
        this.log.warn(`Ending raid mode couldn't put back the slowmode in ${entry.channelId}.`, error);
      }
    }

    if (state.invitesPaused) {
      if (!guild.invitesDisabled()) result.invites = "left-closed";
      else {
        try {
          await guild.setInvitesDisabled(false, `${REASON} ended`);
          result.invites = "reopened";
        } catch (error: unknown) {
          result.invites = "failed";
          this.log.warn("Ending raid mode couldn't reopen invites. The bot needs Manage Server.", error);
        }
      }
    }

    for (const hold of [...state.held]) {
      const outcome = await this.release(guild, state, hold.userId, verifiedRoleId, heldAction);
      if (outcome === "admitted") result.admitted += 1;
      else if (outcome === "kicked") result.kicked += 1;
      else if (outcome === "left") result.left += 1;
      else if (outcome === "failed") result.heldFailed += 1;
    }

    result.summary = summarize(result);
    if (state.reviewChannelId) await guild.postStatus(state.reviewChannelId, state.statusMessageId, buildRaidEnded(endedBy, result.summary)).catch(() => null);
    await this.storage.end(guild.id);
    this.states.delete(guild.id);
    this.log.info(`Raid mode ended in ${guild.id}: ${result.restored} channels restored, invites ${result.invites}, ${result.admitted} let in, ${result.kicked} kicked.`);
    return result;
  }

  /** Lets one held member in, or kicks them. The hold is removed from storage only once Discord accepted the change. */
  private async release(guild: RaidGuildHandle, state: RaidState, userId: string, verifiedRoleId: string | undefined, action: "admit" | "kick"): Promise<"admitted" | "kicked" | "left" | "failed"> {
    const hold = state.held.find((member) => member.userId === userId);
    const drop = async (): Promise<void> => {
      state.held = state.held.filter((member) => member.userId !== userId);
      await this.storage.removeHeld(guild.id, userId);
    };
    const member = await guild.member(userId).catch(() => null);
    if (!member) { await drop(); return "left"; }
    try {
      if (action === "kick") {
        if (!member.kickable) throw new Error("The bot can't kick this member.");
        await member.kick(`${REASON}: not let in`);
        await drop();
        return "kicked";
      }
      if (hold?.kind === "timeout" && isOwnTimeout(member.timeoutUntil, hold.timeoutUntil)) await member.setTimeoutUntil(null, `${REASON}: let in`);
      // Dropped before the role is added, so the verified role listener does not see a held member.
      await drop();
      if (verifiedRoleId && !member.pending && !member.hasRole(verifiedRoleId)) await member.addRole(verifiedRoleId, `${REASON}: let in`);
      return "admitted";
    } catch (error: unknown) {
      this.log.warn(`Raid mode couldn't ${action === "kick" ? "kick" : "let in"} ${userId}.`, error);
      return "failed";
    }
  }

  private async postStatus(guild: RaidGuildHandle, state: RaidState): Promise<boolean> {
    if (!state.reviewChannelId) return true;
    try {
      const messageId = await guild.postStatus(state.reviewChannelId, state.statusMessageId, buildRaidStatus(state));
      if (!messageId) return false;
      if (messageId !== state.statusMessageId) {
        state.statusMessageId = messageId;
        await this.storage.setStatusMessage(guild.id, messageId);
      }
      return true;
    } catch (error: unknown) {
      this.log.warn("Raid mode couldn't update its status card.", error);
      return false;
    }
  }

  /** Coalesces status edits: a burst of joins edits the card once per `STATUS_REFRESH_MS`. */
  private scheduleStatus(guild: RaidGuildHandle): void {
    const state = this.states.get(guild.id);
    if (!state?.reviewChannelId || state.ending || this.statusTimers.has(guild.id)) return;
    const timer = setTimeout(() => {
      this.statusTimers.delete(guild.id);
      const current = this.states.get(guild.id);
      if (current && !current.ending) void this.serialize(guild.id, () => this.postStatus(guild, current));
    }, STATUS_REFRESH_MS);
    timer.unref?.();
    this.statusTimers.set(guild.id, timer);
  }

  private serialize<T>(guildId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(guildId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    const settled = next.catch(() => undefined);
    this.chains.set(guildId, settled);
    void settled.then(() => { if (this.chains.get(guildId) === settled) this.chains.delete(guildId); });
    return next;
  }
}

/** The lines staff see after raid mode ends. */
function summarize(result: EndResult): string[] {
  const lines = [`**Slowmode:** put back in ${result.restored} channel${result.restored === 1 ? "" : "s"}`];
  if (result.keptByStaff.length) lines.push(`**Kept:** staff changed the slowmode in ${result.keptByStaff.map((id) => `<#${id}>`).join(", ")} during the raid, so theirs stays`);
  if (result.failed.length) lines.push(`**Not put back:** ${result.failed.map((entry) => `<#${entry.channelId}> (was ${entry.previousSeconds}s)`).join(", ")}. Set these by hand.`);
  lines.push({
    reopened: "**Invites:** open again",
    "left-closed": "**Invites:** staff reopened them during the raid",
    "not-paused": "**Invites:** not changed by raid mode",
    failed: "**Invites:** still paused, because Discord refused. Reopen them in Server Settings.",
  }[result.invites]);
  const held = [`${result.admitted} let in`, `${result.kicked} kicked`, `${result.left} already gone`];
  if (result.heldFailed) held.push(`${result.heldFailed} not changed (check the bot's role position)`);
  lines.push(`**Held members:** ${held.join(", ")}`);
  return lines;
}

/** Discord's side of one member for raid mode. */
function discordRaidMember(member: GuildMember): RaidMemberHandle {
  return {
    id: member.id,
    bot: member.user.bot,
    pending: member.pending,
    hasRole: (roleId) => member.roles.cache.has(roleId),
    timeoutUntil: member.communicationDisabledUntilTimestamp,
    moderatable: member.moderatable,
    kickable: member.kickable,
    addRole: async (roleId, reason) => { await member.roles.add(roleId, reason); },
    setTimeoutUntil: async (until, reason) => { await member.disableCommunicationUntil(until, reason); },
    kick: async (reason) => { await member.kick(reason); },
  };
}

/** Discord's side of raid mode for one server. */
function discordRaidGuild(guild: Guild): RaidGuildHandle {
  const channelHandle = (channel: NonNullable<ReturnType<Guild["channels"]["cache"]["get"]>>): RaidChannelHandle | null => {
    if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildForum) return null;
    return {
      id: channel.id,
      takesSlowmode: true,
      slowmode: channel.rateLimitPerUser ?? 0,
      manageable: channel.manageable,
      setSlowmode: async (seconds, reason) => { await channel.setRateLimitPerUser(seconds, reason); },
    };
  };
  return {
    id: guild.id,
    invitesDisabled: () => guild.features.includes(GuildFeature.InvitesDisabled),
    setInvitesDisabled: async (disabled) => { await guild.disableInvites(disabled); },
    channels: async () => {
      const channels = await guild.channels.fetch();
      return [...channels.values()].flatMap((channel) => (channel ? [channelHandle(channel)].filter((handle): handle is RaidChannelHandle => handle !== null) : []));
    },
    channel: async (id) => {
      const channel = await guild.channels.fetch(id, { force: true }).catch(() => null);
      return channel ? channelHandle(channel) : null;
    },
    member: async (id) => {
      const member = await guild.members.fetch({ user: id, force: true }).catch(() => null);
      return member ? discordRaidMember(member) : null;
    },
    postStatus: async (channelId, messageId, payload) => {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased()) return null;
      if (messageId) {
        const message = await channel.messages.fetch(messageId).catch(() => null);
        if (message) { await message.edit(payload); return message.id; }
      }
      return (await channel.send(payload)).id;
    },
  };
}

export { RaidModeService, discordRaidGuild, discordRaidMember, summarize, type AdmitResult, type EndResult, type RaidGuildHandle, type RaidMemberHandle, type StartOptions, type StartResult };
