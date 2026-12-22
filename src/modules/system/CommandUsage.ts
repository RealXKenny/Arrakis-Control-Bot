import { easternDayAndHour } from "../../shared/time/eastern.js";
import type { CommandUsageStorage } from "../../infrastructure/database/stats/CommandUsageRepository.js";
import { COMMAND_NAME } from "./CommandReplyTimes.js";

/**
 * Command usage counts (#142). Every slash and context menu command that starts running is counted by full command
 * path (`bank balance`, `Report message`) and day. The counts are kept in memory for up to a minute, then added to
 * PostgreSQL (`bot_command_usage`), so a restart loses at most the last minute and every shard adds its own counts.
 *
 * The five-minute stats feed (`POST /api/v1/bot/stats`) carries the last 30 days as its `commandUsage` section (see
 * `commandUsageSection`), which the dashboard's Discord bot page shows: the most used commands and the commands no one
 * used. Counts only: never members, guilds, channels, options or message content.
 */

/** The days the dashboard shows. */
export const COMMAND_USAGE_DAYS = 30;
/** Days kept in PostgreSQL: a little more than shown, so the 30-day window is always complete. */
export const COMMAND_USAGE_KEEP_DAYS = 40;
/** At most this many names (used or unused) go to the dashboard; the bot has about 200 command paths. */
export const COMMAND_USAGE_MAX_NAMES = 300;
/** Pending names per day kept in memory while the database is unreachable; later names count as `other`. */
const MAX_PENDING_NAMES = 500;

/** The `commandUsage` section of the stats feed. */
export interface CommandUsageSection {
  days: number;
  /** The first day (New York, `YYYY-MM-DD`) with counts inside the window, or null when there are none yet. */
  since: string | null;
  /** Every command use in the window. */
  total: number;
  /** Used commands, most used first. */
  used: Array<{ name: string; uses: number }>;
  /** Known commands with no use in the window, by name. */
  unused: string[];
}

const usageDay = (at: Date): string => easternDayAndHour(at.getTime()).day;

interface RecorderOptions {
  intervalMs: number;
  /** Prune old days (primary shard only, so the delete runs once). */
  prune: boolean;
  warn(message: string): void;
  info(message: string): void;
  now?: () => Date;
}

export class CommandUsageRecorder {
  /** Day to command to uses, not yet stored. */
  private pending = new Map<string, Map<string, number>>();
  private timer?: ReturnType<typeof setInterval>;
  private flushing?: Promise<void>;
  private failing = false;
  private prunedDay?: string;

  public constructor(private readonly storage: CommandUsageStorage, private readonly options: RecorderOptions) {}

  /** Creates the table (idempotent). */
  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  /** A command started running. Names that do not look like a command count as `other`. */
  public record(name: string): void {
    const trimmed = name.trim();
    this.add(usageDay(this.now()), COMMAND_NAME.test(trimmed) ? trimmed : "other", 1);
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.options.intervalMs);
    this.timer.unref();
  }

  /** Stops the timer and stores what is still pending. */
  public async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.flush();
  }

  /**
   * Stores the pending counts. A failed write puts them back (bounded), so the next flush tries again; a failure is
   * logged once until a write works again. Concurrent calls share one flush.
   */
  public flush(): Promise<void> {
    this.flushing ??= this.write().finally(() => {
      this.flushing = undefined;
    });
    return this.flushing;
  }

  /** How many uses are waiting to be stored (for tests and diagnostics). */
  public pendingUses(): number {
    let total = 0;
    for (const counts of this.pending.values()) for (const count of counts.values()) total += count;
    return total;
  }

  private async write(): Promise<void> {
    const batch = this.pending;
    this.pending = new Map();
    for (const [day, counts] of batch) {
      try {
        await this.storage.add(day, counts);
        batch.delete(day);
      } catch (error) {
        if (!this.failing) this.options.warn(`Command usage counts could not be stored; they are kept and retried: ${error instanceof Error ? error.message : String(error)}`);
        this.failing = true;
        // Put back this day and every day not yet tried; counts recorded meanwhile are added on top.
        for (const [pendingDay, pendingCounts] of batch) for (const [command, count] of pendingCounts) this.add(pendingDay, command, count);
        return;
      }
    }
    if (this.failing) this.options.info("Command usage counts are stored again.");
    this.failing = false;
    await this.pruneOncePerDay();
  }

  private async pruneOncePerDay(): Promise<void> {
    if (!this.options.prune) return;
    const today = usageDay(this.now());
    if (this.prunedDay === today) return;
    try {
      await this.storage.prune(COMMAND_USAGE_KEEP_DAYS);
      this.prunedDay = today;
    } catch (error) {
      // Not urgent: the next flush tries again, and old rows only take a little space meanwhile.
      this.options.warn(`Old command usage counts could not be removed: ${error instanceof Error ? error.message : String(error)}`);
      this.prunedDay = today;
    }
  }

  private add(day: string, command: string, count: number): void {
    let counts = this.pending.get(day);
    if (!counts) {
      counts = new Map();
      this.pending.set(day, counts);
    }
    const key = counts.has(command) || counts.size < MAX_PENDING_NAMES ? command : "other";
    counts.set(key, Math.min(Number.MAX_SAFE_INTEGER, (counts.get(key) ?? 0) + count));
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

/**
 * Builds the stats feed section from the stored 30-day totals and the bot's known command paths
 * (`data/commands.json`). Unused commands are the known paths with no row; `other` is never listed as unused.
 */
export function commandUsageSection(
  rows: ReadonlyArray<{ command: unknown; uses: unknown }>,
  since: string | null,
  knownCommands: Iterable<string>,
): CommandUsageSection {
  const used = new Map<string, number>();
  for (const row of rows) {
    const name = typeof row.command === "string" ? row.command.trim() : "";
    const uses = Number(row.uses);
    if (!COMMAND_NAME.test(name) || !Number.isFinite(uses) || uses <= 0) continue;
    used.set(name, Math.min(100_000_000, (used.get(name) ?? 0) + Math.round(uses)));
  }
  const sorted = [...used].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, uses]) => ({ name, uses }));
  const unused = [...new Set(knownCommands)].filter((name) => COMMAND_NAME.test(name) && !used.has(name)).sort((a, b) => a.localeCompare(b));
  return {
    days: COMMAND_USAGE_DAYS,
    since: since && /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : null,
    total: Math.min(100_000_000, sorted.reduce((sum, entry) => sum + entry.uses, 0)),
    used: sorted.slice(0, COMMAND_USAGE_MAX_NAMES),
    unused: unused.slice(0, COMMAND_USAGE_MAX_NAMES),
  };
}
