/**
 * Command reply times (#146). Records how long each slash and context menu command took to run, from the moment it
 * started (its preconditions passed) until it finished, using the duration Sapphire measures for its
 * `ChatInputCommandFinish` and `ContextMenuCommandFinish` events. That is the bot's own work, including every
 * dashboard and Console call a command waits for; Discord's delivery of the interaction is not included, so the number
 * cannot be skewed by clock differences between Discord and the host.
 *
 * The once-a-minute dashboard check-in carries `report()`: the last hour overall plus the most used commands, each
 * with its count, median, 95th percentile and how many finished within one second. The dashboard's Discord bot page
 * shows it, which is how the "95% within one second" goal is tracked. Command names only: never members, guilds,
 * options or message content.
 *
 * Bounded memory: samples older than the window are dropped, each command keeps at most `MAX_SAMPLES` recent ones and
 * at most `MAX_COMMANDS` names are tracked (later names count under `other`).
 */

export interface ReplyTimeStats {
  count: number;
  p50Ms: number | null;
  p95Ms: number | null;
  /** How many of `count` finished in under one second. */
  underOneSecond: number;
}

export interface CommandReplyTimeStats extends ReplyTimeStats {
  name: string;
}

export interface ReplyTimesReport extends ReplyTimeStats {
  windowMinutes: number;
  /** The most used commands in the window, most used first. */
  commands: CommandReplyTimeStats[];
}

export const REPLY_WINDOW_MS = 60 * 60_000;
export const REPLY_REPORT_COMMANDS = 15;
const MAX_SAMPLES = 2_000;
const MAX_COMMANDS = 150;
const MAX_DURATION_MS = 900_000;
const ONE_SECOND_MS = 1_000;
/** A command path or Apps command name; the dashboard checks names against the same pattern. */
export const COMMAND_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _'’.-]{0,63}$/u;

/** Nearest-rank percentile of sorted values. */
function percentile(sorted: readonly number[], share: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))]!;
}

function statsOf(durations: readonly number[]): ReplyTimeStats {
  const sorted = [...durations].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    underOneSecond: sorted.filter((value) => value < ONE_SECOND_MS).length,
  };
}

export class CommandReplyTimes {
  /** Command name -> [finished at, duration ms], oldest first. */
  private readonly samples = new Map<string, Array<[number, number]>>();

  public constructor(private readonly now: () => number = Date.now, private readonly windowMs = REPLY_WINDOW_MS) {}

  /**
   * One command finished. `name` is the full command path ("bank balance", "Report message"); anything that does not
   * look like a command name is counted as `other`.
   */
  public record(name: string, durationMs: number): void {
    if (!Number.isFinite(durationMs)) return;
    const at = this.now();
    let key = COMMAND_NAME.test(name.trim()) ? name.trim() : "other";
    if (!this.samples.has(key) && this.samples.size >= MAX_COMMANDS) {
      this.prune(at);
      if (this.samples.size >= MAX_COMMANDS) key = "other";
    }
    const list = this.samples.get(key) ?? [];
    list.push([at, Math.min(MAX_DURATION_MS, Math.max(0, Math.round(durationMs)))]);
    if (list.length > MAX_SAMPLES) list.splice(0, list.length - MAX_SAMPLES);
    this.samples.set(key, list);
  }

  /** The last window: overall and the most used commands. */
  public report(): ReplyTimesReport {
    this.prune(this.now());
    const all: number[] = [];
    const commands: CommandReplyTimeStats[] = [];
    for (const [name, list] of this.samples) {
      const durations = list.map(([, ms]) => ms);
      all.push(...durations);
      commands.push({ name, ...statsOf(durations) });
    }
    commands.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { windowMinutes: Math.round(this.windowMs / 60_000), ...statsOf(all), commands: commands.slice(0, REPLY_REPORT_COMMANDS) };
  }

  private prune(at: number): void {
    const oldest = at - this.windowMs;
    for (const [name, list] of this.samples) {
      const keep = list.findIndex(([finished]) => finished >= oldest);
      if (keep === -1) this.samples.delete(name);
      else if (keep > 0) list.splice(0, keep);
    }
  }
}

/** The full command path of a slash command interaction: "market-watch add", "bank balance", "help". */
export function chatInputCommandPath(interaction: {
  commandName: string;
  options: { getSubcommandGroup(required?: boolean): string | null; getSubcommand(required?: boolean): string | null };
}): string {
  let group: string | null = null;
  let sub: string | null = null;
  try {
    group = interaction.options.getSubcommandGroup(false);
    sub = interaction.options.getSubcommand(false);
  } catch {
    // A command without subcommands: just its name.
  }
  return [interaction.commandName, group, sub].filter(Boolean).join(" ");
}
