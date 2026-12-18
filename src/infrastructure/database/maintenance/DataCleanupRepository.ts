import type { Pool } from "pg";

/** The kinds of finished data the daily cleanup removes (#144). */
type CleanupKind = "giveaways" | "polls" | "lfg" | "broadcasts";

/** What one day's cleanup did, as stored in `bot_data_cleanup_runs`. */
interface CleanupRun {
  day: string;
  startedAt: Date;
  finishedAt: Date | null;
  removed: Partial<Record<CleanupKind, number>>;
  error: string | null;
}

interface DataCleanupStorage {
  initialize(): Promise<void>;
  /** Claims today's run. Resolves false when this day already ran (or is running) in any process. */
  claimDay(day: string): Promise<boolean>;
  /** Removes up to `limit` rows of one kind finished before `cutoff`. Resolves how many were removed. */
  deleteBatch(kind: CleanupKind, cutoff: Date, limit: number): Promise<number>;
  finish(day: string, removed: Partial<Record<CleanupKind, number>>, error: string | null): Promise<void>;
  /** The newest run, for logs and status views. */
  last(): Promise<CleanupRun | null>;
  /** Forgets run records older than `cutoff`. */
  pruneRuns(cutoff: Date): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_data_cleanup_runs (
  day DATE PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  removed JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT
);`;

/**
 * One fixed statement per kind; the kind never becomes SQL text, and the cutoff and batch size are parameters.
 * Each removes only finished rows:
 * - giveaways: `ended` and past their end; entries and rerolls go with them (`ON DELETE CASCADE`).
 * - polls: `ended` and closed (or due) before the cutoff; votes go with them (`ON DELETE CASCADE`).
 * - lfg: `closed` and past their closing time.
 * - broadcasts: finished staff broadcasts (`status = 'done'`); an unfinished row is kept as the record of a send
 *   that stopped halfway.
 * `LIMIT` inside the subquery keeps each statement short, so the cleanup never holds long locks.
 */
const DELETE_SQL: Record<CleanupKind, string> = {
  giveaways: `DELETE FROM bot_giveaways WHERE id IN (
    SELECT id FROM bot_giveaways WHERE ended = TRUE AND ends_at < $1 ORDER BY ends_at LIMIT $2)`,
  polls: `DELETE FROM bot_polls WHERE id IN (
    SELECT id FROM bot_polls WHERE ended = TRUE AND COALESCE(closed_at, ends_at) < $1 ORDER BY ends_at LIMIT $2)`,
  lfg: `DELETE FROM bot_lfg_posts WHERE id IN (
    SELECT id FROM bot_lfg_posts WHERE closed = TRUE AND closes_at < $1 ORDER BY closes_at LIMIT $2)`,
  broadcasts: `DELETE FROM bot_game_broadcasts WHERE id IN (
    SELECT id FROM bot_game_broadcasts WHERE status = 'done' AND created_at < $1 ORDER BY created_at LIMIT $2)`,
};

/** The table each kind deletes from, so a kind whose feature table was never created is skipped, not an error. */
const TABLES: Record<CleanupKind, string> = { giveaways: "bot_giveaways", polls: "bot_polls", lfg: "bot_lfg_posts", broadcasts: "bot_game_broadcasts" };

interface RunRow {
  day: string;
  started_at: Date;
  finished_at: Date | null;
  removed: Partial<Record<CleanupKind, number>>;
  error: string | null;
}

/**
 * Storage for the daily cleanup of old data (#144): the run record (`bot_data_cleanup_runs`, created by `initialize`
 * only, like the other bot tables) and the batched deletes. The day row is the claim, so the cleanup runs once a
 * day even with several processes or a restart in the cleanup hour.
 */
class DataCleanupRepository implements DataCleanupStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async claimDay(day: string): Promise<boolean> {
    const result = await this.pool.query("INSERT INTO bot_data_cleanup_runs (day) VALUES ($1::date) ON CONFLICT (day) DO NOTHING", [day]);
    return (result.rowCount ?? 0) === 1;
  }

  public async deleteBatch(kind: CleanupKind, cutoff: Date, limit: number): Promise<number> {
    const exists = await this.pool.query<{ found: boolean }>("SELECT to_regclass($1) IS NOT NULL AS found", [TABLES[kind]]);
    if (!exists.rows[0]?.found) return 0;
    const result = await this.pool.query(DELETE_SQL[kind], [cutoff, limit]);
    return result.rowCount ?? 0;
  }

  public async finish(day: string, removed: Partial<Record<CleanupKind, number>>, error: string | null): Promise<void> {
    await this.pool.query("UPDATE bot_data_cleanup_runs SET finished_at = NOW(), removed = $2::jsonb, error = $3 WHERE day = $1::date", [day, JSON.stringify(removed), error]);
  }

  public async last(): Promise<CleanupRun | null> {
    const result = await this.pool.query<RunRow>("SELECT to_char(day, 'YYYY-MM-DD') AS day, started_at, finished_at, removed, error FROM bot_data_cleanup_runs ORDER BY day DESC LIMIT 1");
    const row = result.rows[0];
    return row ? { day: row.day, startedAt: row.started_at, finishedAt: row.finished_at, removed: row.removed, error: row.error } : null;
  }

  public async pruneRuns(cutoff: Date): Promise<void> {
    await this.pool.query("DELETE FROM bot_data_cleanup_runs WHERE started_at < $1", [cutoff]);
  }
}

export { DataCleanupRepository, type CleanupKind, type CleanupRun, type DataCleanupStorage };
