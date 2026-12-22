import type { Pool } from "pg";

import { commandUsageSection, COMMAND_USAGE_DAYS, type CommandUsageSection } from "../../../modules/system/CommandUsage.js";

/** Counts for the dashboard's staff pages. Aggregates only: no ids, names, channels or message text leave here. */
export interface BotStatsSections {
  tickets: {
    open: number;
    unclaimed: number;
    opened24h: number;
    opened7d: number;
    closed7d: number;
    medianCloseHours7d: number | null;
    openedPerDay: number[];
    byCategory: { label: string; value: number }[];
  } | null;
  suggestions: { posts: number; new7d: number; inProgress: number; implemented: number } | null;
  giveaways: { active: number; activeEntries: number; ended30d: number } | null;
  honeypot: { caught24h: number; caught7d: number; caught30d: number } | null;
  applications: { pending: number; decided30d: number } | null;
  reminders: { pending: number } | null;
  levels: { members: number; active7d: number } | null;
  messages: { archived24h: number; deleted24h: number; perDay: number[] } | null;
  voiceRooms: { active: number } | null;
  /** Command uses over the last 30 days (#142): used commands by count and known commands nobody used. */
  commandUsage: CommandUsageSection | null;
}

export type BotStatsSection = keyof BotStatsSections;

const DAYS = 14;
const n = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(100_000_000, Math.round(parsed)) : 0;
};

/** Fold `(age, count)` rows (age 0 = today, UTC) into 14 counts, oldest first. */
export function perDay(rows: Array<{ age: unknown; count: unknown }>): number[] {
  const values = new Array<number>(DAYS).fill(0);
  for (const row of rows) {
    const age = Number(row.age);
    if (Number.isInteger(age) && age >= 0 && age < DAYS) values[DAYS - 1 - age] += n(row.count);
  }
  return values;
}

const DAY_AGE = (column: string) => `((NOW() AT TIME ZONE 'America/New_York')::date - (${column} AT TIME ZONE 'America/New_York')::date)`;
const SINCE_DAYS = (column: string) => `${column} >= (NOW() AT TIME ZONE 'America/New_York')::date - ${DAYS - 1}`;

export class BotStatsRepository {
  /**
   * @param knownCommands every runnable command path (`data/commands.json`), so the usage section can list the commands
   *   nobody used. Defaults to none.
   */
  public constructor(private readonly pool: Pick<Pool, "query">, private readonly knownCommands: () => Iterable<string> = () => []) {}

  public async read(sections: ReadonlySet<BotStatsSection>, onError: (section: BotStatsSection, error: unknown) => void): Promise<BotStatsSections> {
    const readers: { [K in BotStatsSection]: () => Promise<BotStatsSections[K]> } = {
      tickets: () => this.tickets(),
      suggestions: () => this.suggestions(),
      giveaways: () => this.giveaways(),
      honeypot: () => this.honeypot(),
      applications: () => this.applications(),
      reminders: () => this.reminders(),
      levels: () => this.levels(),
      messages: () => this.messages(),
      voiceRooms: () => this.voiceRooms(),
      commandUsage: () => this.commandUsage(),
    };
    const keys = Object.keys(readers) as BotStatsSection[];
    // One section at a time on the background pool: this runs every few minutes and must never crowd out replies.
    const result = {} as Record<BotStatsSection, unknown>;
    for (const key of keys) {
      if (!sections.has(key)) {
        result[key] = null;
        continue;
      }
      try {
        result[key] = await readers[key]();
      } catch (error) {
        onError(key, error);
        result[key] = null;
      }
    }
    return result as unknown as BotStatsSections;
  }

  private async tickets(): Promise<BotStatsSections["tickets"]> {
    const [totals, days, categories] = await Promise.all([
      this.pool.query(`SELECT
          COUNT(*) FILTER (WHERE status = 'open') AS open,
          COUNT(*) FILTER (WHERE status = 'open' AND claimed_by IS NULL) AS unclaimed,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours') AS opened24h,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days') AS opened7d,
          COUNT(*) FILTER (WHERE closed_at >= NOW() - INTERVAL '7 days') AS closed7d,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM closed_at - created_at) / 3600)
            FILTER (WHERE closed_at >= NOW() - INTERVAL '7 days') AS median
        FROM tickets`),
      this.pool.query(`SELECT ${DAY_AGE("created_at")} AS age, COUNT(*) AS count FROM tickets WHERE ${SINCE_DAYS("created_at")} GROUP BY 1`),
      this.pool.query(`SELECT category AS label, COUNT(*) AS value FROM tickets WHERE created_at >= NOW() - INTERVAL '30 days'
        GROUP BY category ORDER BY value DESC, category LIMIT 8`),
    ]);
    const row = totals.rows[0] ?? {};
    const median = row.median === null || row.median === undefined ? null : Number(row.median);
    return {
      open: n(row.open),
      unclaimed: n(row.unclaimed),
      opened24h: n(row.opened24h),
      opened7d: n(row.opened7d),
      closed7d: n(row.closed7d),
      medianCloseHours7d: median !== null && Number.isFinite(median) ? Math.min(100_000, Math.max(0, Math.round(median * 10) / 10)) : null,
      openedPerDay: perDay(days.rows),
      byCategory: categories.rows
        .map((category: { label: unknown; value: unknown }) => ({ label: String(category.label ?? "").trim().slice(0, 80), value: n(category.value) }))
        .filter((category: { label: string }) => category.label.length > 0),
    };
  }

  private async suggestions(): Promise<BotStatsSections["suggestions"]> {
    const result = await this.pool.query(`SELECT
        (SELECT COUNT(*) FROM suggestion_posts) AS posts,
        (SELECT COUNT(*) FROM suggestion_posts WHERE created_at >= NOW() - INTERVAL '7 days') AS new7d,
        (SELECT COUNT(*) FROM suggestion_features WHERE status = 'in_progress') AS in_progress,
        (SELECT COUNT(*) FROM suggestion_features WHERE status = 'implemented') AS implemented`);
    const row = result.rows[0] ?? {};
    return { posts: n(row.posts), new7d: n(row.new7d), inProgress: n(row.in_progress), implemented: n(row.implemented) };
  }

  private async giveaways(): Promise<BotStatsSections["giveaways"]> {
    const result = await this.pool.query(`SELECT
        (SELECT COUNT(*) FROM bot_giveaways WHERE NOT ended) AS active,
        (SELECT COUNT(*) FROM bot_giveaway_entries e JOIN bot_giveaways g ON g.id = e.giveaway_id WHERE NOT g.ended) AS entries,
        (SELECT COUNT(*) FROM bot_giveaways WHERE ended AND ends_at >= NOW() - INTERVAL '30 days') AS ended30d`);
    const row = result.rows[0] ?? {};
    return { active: n(row.active), activeEntries: n(row.entries), ended30d: n(row.ended30d) };
  }

  private async honeypot(): Promise<BotStatsSections["honeypot"]> {
    const result = await this.pool.query(`SELECT
        COUNT(*) FILTER (WHERE caught_at >= NOW() - INTERVAL '24 hours') AS day,
        COUNT(*) FILTER (WHERE caught_at >= NOW() - INTERVAL '7 days') AS week,
        COUNT(*) AS month
      FROM bot_honeypot_incidents WHERE caught_at >= NOW() - INTERVAL '30 days'`);
    const row = result.rows[0] ?? {};
    return { caught24h: n(row.day), caught7d: n(row.week), caught30d: n(row.month) };
  }

  private async applications(): Promise<BotStatsSections["applications"]> {
    const result = await this.pool.query(`SELECT
        COUNT(*) FILTER (WHERE status = 'pending') AS pending,
        COUNT(*) FILTER (WHERE decided_at >= NOW() - INTERVAL '30 days') AS decided
      FROM bot_staff_applications`);
    const row = result.rows[0] ?? {};
    return { pending: n(row.pending), decided30d: n(row.decided) };
  }

  private async reminders(): Promise<BotStatsSections["reminders"]> {
    const result = await this.pool.query("SELECT COUNT(*) AS pending FROM bot_reminders");
    return { pending: n(result.rows[0]?.pending) };
  }

  private async levels(): Promise<BotStatsSections["levels"]> {
    const result = await this.pool.query(`SELECT COUNT(*) AS members,
        COUNT(*) FILTER (WHERE updated_at >= NOW() - INTERVAL '7 days') AS active
      FROM community_levels`);
    const row = result.rows[0] ?? {};
    return { members: n(row.members), active7d: n(row.active) };
  }

  private async messages(): Promise<BotStatsSections["messages"]> {
    const [totals, days] = await Promise.all([
      this.pool.query(`SELECT
          (SELECT COUNT(*) FROM bot_discord_messages WHERE created_at >= NOW() - INTERVAL '24 hours') AS archived,
          (SELECT COUNT(*) FROM bot_discord_messages WHERE deleted_at >= NOW() - INTERVAL '24 hours') AS deleted`),
      this.pool.query(`SELECT ${DAY_AGE("created_at")} AS age, COUNT(*) AS count FROM bot_discord_messages WHERE ${SINCE_DAYS("created_at")} GROUP BY 1`),
    ]);
    const row = totals.rows[0] ?? {};
    return { archived24h: n(row.archived), deleted24h: n(row.deleted), perDay: perDay(days.rows) };
  }

  private async voiceRooms(): Promise<BotStatsSections["voiceRooms"]> {
    const result = await this.pool.query("SELECT COUNT(*) AS active FROM bot_voice_rooms WHERE channel_id IS NOT NULL");
    return { active: n(result.rows[0]?.active) };
  }

  /** The last 30 New York days (today included) of `bot_command_usage`, written by `CommandUsageRecorder` (#142). */
  private async commandUsage(): Promise<BotStatsSections["commandUsage"]> {
    const since = `(NOW() AT TIME ZONE 'America/New_York')::date - ${COMMAND_USAGE_DAYS - 1}`;
    const [rows, first] = await Promise.all([
      this.pool.query(`SELECT command, SUM(uses) AS uses FROM bot_command_usage WHERE day >= ${since} GROUP BY command`),
      this.pool.query(`SELECT to_char(MIN(day), 'YYYY-MM-DD') AS since FROM bot_command_usage WHERE day >= ${since}`),
    ]);
    const firstDay = first.rows[0]?.since;
    return commandUsageSection(rows.rows, typeof firstDay === "string" ? firstDay : null, this.knownCommands());
  }
}
