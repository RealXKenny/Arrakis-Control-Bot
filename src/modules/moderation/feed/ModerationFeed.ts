import { AuditLogEvent, type Guild, type GuildAuditLogsEntry } from "discord.js";
import {
  ModerationEventsRejectedError,
  ModerationFeedUnsupportedError,
  WARNING_ACTIONS,
  type DashboardModerationClient,
  type ModerationAction,
  type ModerationEvent,
} from "../../../infrastructure/http/dashboard/DashboardModerationClient.js";

const FLUSH_MS = 10_000;
const BATCH = 50;
const MAX_QUEUE = 500;
const REASON_MAX = 500;

interface FeedLog { warn(message: string): void; info(message: string): void }

type Change = { key: string; old?: unknown; new?: unknown };
type EntryLike = Pick<GuildAuditLogsEntry, "id" | "action" | "targetId" | "executorId" | "reason" | "createdTimestamp"> & {
  changes: readonly Change[];
  target?: unknown;
  executor?: { username?: string | null; globalName?: string | null } | null;
};

function userName(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const user = value as { globalName?: unknown; username?: unknown };
  const name = typeof user.globalName === "string" && user.globalName ? user.globalName : typeof user.username === "string" ? user.username : null;
  return name ? name.slice(0, 100) : null;
}

function timeoutChange(entry: EntryLike): { action: ModerationAction; until: string | null } | null {
  const change = entry.changes.find((item) => item.key === "communication_disabled_until");
  if (!change) return null;
  const until = typeof change.new === "string" && Number.isFinite(Date.parse(change.new)) ? new Date(change.new).toISOString() : null;
  return until ? { action: "timeout", until } : { action: "timeout-lifted", until: null };
}

/**
 * Turns one Discord audit log entry into a moderation event, or null when it is not a moderation action. Covers bans,
 * unbans, kicks, timeouts (set and lifted) and AutoMod blocks and timeouts, whoever did them: the bot's commands and
 * honeypot, staff in Discord's own menus, or AutoMod.
 */
export function moderationEvent(entry: EntryLike, botId: string | null): ModerationEvent | null {
  let action: ModerationAction | null = null;
  let until: string | null = null;
  switch (entry.action) {
    case AuditLogEvent.MemberBanAdd: action = "ban"; break;
    case AuditLogEvent.MemberBanRemove: action = "unban"; break;
    case AuditLogEvent.MemberKick: action = "kick"; break;
    case AuditLogEvent.MemberUpdate:
    case AuditLogEvent.AutoModerationUserCommunicationDisabled: {
      const timeout = timeoutChange(entry);
      if (!timeout && entry.action === AuditLogEvent.AutoModerationUserCommunicationDisabled) action = "timeout";
      else if (timeout) ({ action, until } = timeout);
      break;
    }
    case AuditLogEvent.AutoModerationBlockMessage: action = "automod-block"; break;
    default: return null;
  }
  if (!action || !entry.targetId || !/^\d{15,25}$/.test(entry.targetId)) return null;
  const automod = entry.action === AuditLogEvent.AutoModerationBlockMessage || entry.action === AuditLogEvent.AutoModerationUserCommunicationDisabled;
  return {
    id: entry.id,
    action,
    targetId: entry.targetId,
    targetName: userName(entry.target),
    moderatorId: automod ? null : entry.executorId ?? null,
    moderatorName: automod ? "AutoMod" : userName(entry.executor),
    viaBot: Boolean(botId && entry.executorId === botId),
    reason: entry.reason ? entry.reason.slice(0, REASON_MAX) : null,
    until,
    at: new Date(entry.createdTimestamp || Date.now()).toISOString(),
  };
}

/**
 * Queues moderation events and sends them to the dashboard in small batches, so a member's history there also shows
 * what happened in Discord. A failed send keeps the queue (up to 500 events) for the next try; an older dashboard
 * without the feed stops it until the bot restarts.
 */
export class ModerationFeed {
  private readonly queue: ModerationEvent[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private sending = false;
  private failing = false;
  private stopped = false;
  /** Set when a dashboard older than 2.1.1 refused a warning; warnings are then kept out until the bot restarts. */
  private warningsUnsupported = false;

  public constructor(
    private readonly client: Pick<DashboardModerationClient, "send">,
    private readonly allowedGuild: (guildId: string) => boolean,
    private readonly log: FeedLog,
  ) {}

  public start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public get pending(): number {
    return this.queue.length;
  }

  /** Records one audit log entry from `guildAuditLogEntryCreate`. */
  public record(entry: EntryLike, guild: Pick<Guild, "id">, botId: string | null): ModerationEvent | null {
    if (this.stopped || !this.allowedGuild(guild.id)) return null;
    const event = moderationEvent(entry, botId);
    if (!event) return null;
    this.queue.push(event);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    return event;
  }

  /**
   * Records an event the bot made itself rather than read from the audit log: warnings and their removal (#53), which
   * Discord has no audit log entry for.
   */
  public recordDirect(event: ModerationEvent, guildId: string): ModerationEvent | null {
    if (this.stopped || this.warningsUnsupported && WARNING_ACTIONS.has(event.action) || !this.allowedGuild(guildId)) return null;
    this.queue.push(event);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    return event;
  }

  public async flush(): Promise<number> {
    if (this.sending || this.stopped || this.queue.length === 0) return 0;
    this.sending = true;
    const batch = this.queue.slice(0, BATCH);
    try {
      await this.client.send(batch);
      this.queue.splice(0, batch.length);
      if (this.failing) this.log.info("The dashboard receives moderation actions again.");
      this.failing = false;
      return batch.length;
    } catch (error) {
      if (error instanceof ModerationEventsRejectedError && batch.some((event) => WARNING_ACTIONS.has(event.action))) {
        // An older dashboard refuses the whole batch over one warning. Drop the warnings so the bans, kicks and
        // timeouts behind them still arrive, instead of retrying the same refused batch forever.
        this.warningsUnsupported = true;
        this.log.warn("The dashboard does not take warnings yet (older than 2.1.1); member histories there will not show them.");
        for (let index = this.queue.length - 1; index >= 0; index--) if (WARNING_ACTIONS.has(this.queue[index]!.action)) this.queue.splice(index, 1);
        return 0;
      }
      if (error instanceof ModerationFeedUnsupportedError) {
        this.log.warn(`${error.message}; member histories there will not show Discord moderation.`);
        this.stopped = true;
        this.queue.length = 0;
        this.stop();
      } else if (!this.failing) {
        this.log.warn(`Sending moderation actions to the dashboard failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      this.failing = true;
      return 0;
    } finally {
      this.sending = false;
    }
  }
}
