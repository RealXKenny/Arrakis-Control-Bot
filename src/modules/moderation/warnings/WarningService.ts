import type { GuildMember } from "discord.js";

import type { WarningConfig, WarningStep } from "../../../infrastructure/config/warnings.js";
import type { ModerationEvent } from "../../../infrastructure/http/dashboard/DashboardModerationClient.js";
import type { AddedWarning, StoredWarning, WarningHistory, WarningStorage } from "../../../infrastructure/database/moderation/WarningRepository.js";
import { describeMinutes, reachedStep } from "./warningPolicy.js";

/** How the automatic timeout went for one warning. */
type TimeoutOutcome =
  /** The member was timed out for the step's length. */
  | "applied"
  /** The member already had a timeout that ends later; it was kept, never shortened. */
  | "kept-longer"
  /** The bot cannot time this member out (role above the bot's, or the owner). */
  | "not-moderatable"
  /** Discord refused the timeout. */
  | "failed";

interface WarnResult extends AddedWarning {
  /** The step this warning reached, or null when it reached none. */
  step: WarningStep | null;
  timeout: TimeoutOutcome | null;
  /** True when the member got the DM about their warning. */
  notified: boolean;
}

interface WarnInput {
  target: GuildMember;
  moderator: GuildMember;
  points: number;
  reason: string;
  /** The `/moderation warn` interaction's ID: a Discord snowflake, so the dashboard keeps the event once. */
  eventId: string;
}

/** Where warnings and their removal go on the dashboard member history (the moderation feed). */
interface WarningFeed {
  recordDirect(event: ModerationEvent, guildId: string): ModerationEvent | null;
}

/** Sends the member their warning DM; resolves false when it could not be delivered in time. */
type WarningNotifier = (member: GuildMember, lines: readonly string[]) => Promise<boolean>;

interface WarningLog { warn(message: string): void }

const REASON_LIMIT = 500;

const displayName = (member: GuildMember): string => (member.user.globalName || member.user.username).slice(0, 100);

/**
 * Warning points (#53): staff warn a member with 1 to 10 points; points count for `WARN_WINDOW_DAYS`; reaching a step
 * in `WARN_TIMEOUT_STEPS` times the member out automatically. Every warning and removal also goes to the dashboard
 * member history through the moderation feed. The bot's own timeout reaches the dashboard through the audit log, like
 * every other timeout, so it is not sent twice.
 */
class WarningService {
  public constructor(
    private readonly storage: WarningStorage,
    private readonly config: WarningConfig,
    private readonly feed: WarningFeed | undefined,
    private readonly notify: WarningNotifier,
    private readonly log: WarningLog,
    private readonly now: () => number = Date.now,
  ) {}

  public get windowDays(): number {
    return this.config.windowDays;
  }

  public get steps(): readonly WarningStep[] {
    return this.config.steps;
  }

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public async warn(input: WarnInput): Promise<WarnResult> {
    const { target, moderator } = input;
    const added = await this.storage.add({ guildId: target.guild.id, userId: target.id, moderatorId: moderator.id, points: input.points, reason: input.reason }, this.config.windowDays);
    const step = reachedStep(added.before, added.total, this.config.steps);
    const timeout = step ? await this.applyTimeout(target, step, added.total) : null;

    this.feed?.recordDirect({
      id: input.eventId,
      action: "warn",
      targetId: target.id,
      targetName: displayName(target),
      moderatorId: moderator.id,
      moderatorName: displayName(moderator),
      viaBot: true,
      reason: `${input.points} point${input.points === 1 ? "" : "s"} (${added.total} in ${this.config.windowDays} days): ${input.reason}`.slice(0, REASON_LIMIT),
      until: null,
      at: added.warning.createdAt.toISOString(),
    }, target.guild.id);

    const lines = [
      `You received a warning in ${target.guild.name}.`,
      `Reason: ${input.reason}`,
      `Warning points: ${added.total} in the last ${this.config.windowDays} days.`,
      ...(timeout === "applied" && step ? [`You are timed out for ${describeMinutes(step.minutes)}.`] : []),
    ];
    const notified = await this.notify(target, lines).catch(() => false);
    return { ...added, step, timeout, notified };
  }

  public history(guildId: string, userId: string, limit: number): Promise<WarningHistory> {
    return this.storage.history(guildId, userId, this.config.windowDays, limit);
  }

  /** Takes a warning back so its points stop counting. A timeout it caused stays; staff lift that themselves. */
  public async remove(guildId: string, id: number, moderator: GuildMember, eventId: string, targetName: string | null): Promise<StoredWarning | null> {
    const removed = await this.storage.remove(guildId, id, moderator.id);
    if (!removed) return null;
    this.feed?.recordDirect({
      id: eventId,
      action: "warning-removed",
      targetId: removed.userId,
      targetName,
      moderatorId: moderator.id,
      moderatorName: displayName(moderator),
      viaBot: true,
      reason: `Warning #${removed.id} (${removed.points} point${removed.points === 1 ? "" : "s"}) removed: ${removed.reason}`.slice(0, REASON_LIMIT),
      until: null,
      at: new Date(this.now()).toISOString(),
    }, guildId);
    return removed;
  }

  /** Times the member out for the step, never shortening a longer timeout they already have. */
  private async applyTimeout(target: GuildMember, step: WarningStep, total: number): Promise<TimeoutOutcome> {
    if (!target.moderatable) return "not-moderatable";
    const until = this.now() + step.minutes * 60_000;
    const current = target.communicationDisabledUntilTimestamp ?? 0;
    if (current >= until) return "kept-longer";
    try {
      await target.timeout(step.minutes * 60_000, `Warning points: ${total} in ${this.config.windowDays} days reached the ${step.points}-point step`);
      return "applied";
    } catch (error: unknown) {
      this.log.warn(`Could not time out ${target.id} after a warning: ${error instanceof Error ? error.message : String(error)}`);
      return "failed";
    }
  }
}

export { WarningService, type TimeoutOutcome, type WarnInput, type WarnResult, type WarningFeed, type WarningNotifier };
