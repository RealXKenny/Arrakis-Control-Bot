import type { Pool } from "pg";

/** One warning staff gave with `/moderation warn`. */
interface StoredWarning {
  id: number;
  guildId: string;
  userId: string;
  moderatorId: string;
  points: number;
  reason: string;
  createdAt: Date;
  /** When staff took the warning back with `/moderation unwarn`; removed warnings no longer count. */
  removedAt: Date | null;
  removedBy: string | null;
}

interface NewWarning {
  guildId: string;
  userId: string;
  moderatorId: string;
  points: number;
  reason: string;
}

/** A saved warning with the member's points in the window before and after it. */
interface AddedWarning {
  warning: StoredWarning;
  /** Points that counted before this warning. */
  before: number;
  /** Points that count now, this warning included. */
  total: number;
}

interface WarningHistory {
  /** Newest first, removed warnings included and marked. */
  warnings: StoredWarning[];
  /** Points that count right now. */
  activePoints: number;
  /** Every warning the member ever had in this server, removed ones included. */
  totalCount: number;
}

interface WarningStorage {
  initialize(): Promise<void>;
  add(warning: NewWarning, windowDays: number): Promise<AddedWarning>;
  history(guildId: string, userId: string, windowDays: number, limit: number): Promise<WarningHistory>;
  /** Marks a warning removed. Null when it does not exist in this server or was already removed. */
  remove(guildId: string, id: number, removedBy: string): Promise<StoredWarning | null>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_member_warnings (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 10),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at TIMESTAMPTZ,
  removed_by TEXT
);
CREATE INDEX IF NOT EXISTS bot_member_warnings_member_idx ON bot_member_warnings (guild_id, user_id, created_at DESC);`;

const COLUMNS = "id, guild_id, user_id, moderator_id, points, reason, created_at, removed_at, removed_by";
/** Points still counting: not removed and given within the window. `$3` is the window in days. */
const ACTIVE_POINTS = `SELECT COALESCE(SUM(points), 0)::int AS points FROM bot_member_warnings
  WHERE guild_id = $1 AND user_id = $2 AND removed_at IS NULL AND created_at > NOW() - make_interval(days => $3::int)`;

interface WarningRow {
  id: string;
  guild_id: string;
  user_id: string;
  moderator_id: string;
  points: number;
  reason: string;
  created_at: Date;
  removed_at: Date | null;
  removed_by: string | null;
}

function toWarning(row: WarningRow): StoredWarning {
  return {
    id: Number(row.id),
    guildId: row.guild_id,
    userId: row.user_id,
    moderatorId: row.moderator_id,
    points: Number(row.points),
    reason: row.reason,
    createdAt: new Date(row.created_at),
    removedAt: row.removed_at ? new Date(row.removed_at) : null,
    removedBy: row.removed_by,
  };
}

/**
 * Member warnings (#53), created by `initialize` only (no numbered migration) like the giveaway and sticky tables: new
 * and additive, so a rollback to an older release still starts and simply ignores the table.
 */
class WarningRepository implements WarningStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  /**
   * Saves a warning and returns the member's points before and after it. A transaction-scoped advisory lock per member
   * makes two staff warning the same member at once see each other's points, so a step's timeout is not skipped.
   */
  public async add(warning: NewWarning, windowDays: number): Promise<AddedWarning> {
    const connection = await this.pool.connect();
    let discard = false;
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`member-warnings:${warning.guildId}:${warning.userId}`]);
      const before = await connection.query<{ points: number }>(ACTIVE_POINTS, [warning.guildId, warning.userId, windowDays]);
      const inserted = await connection.query<WarningRow>(
        `INSERT INTO bot_member_warnings (guild_id, user_id, moderator_id, points, reason) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
        [warning.guildId, warning.userId, warning.moderatorId, warning.points, warning.reason],
      );
      await connection.query("COMMIT");
      const previous = Number(before.rows[0]?.points ?? 0);
      return { warning: toWarning(inserted.rows[0]!), before: previous, total: previous + warning.points };
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => { discard = true; });
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  public async history(guildId: string, userId: string, windowDays: number, limit: number): Promise<WarningHistory> {
    const [rows, active, count] = await Promise.all([
      this.pool.query<WarningRow>(`SELECT ${COLUMNS} FROM bot_member_warnings WHERE guild_id = $1 AND user_id = $2 ORDER BY created_at DESC, id DESC LIMIT $3`, [guildId, userId, limit]),
      this.pool.query<{ points: number }>(ACTIVE_POINTS, [guildId, userId, windowDays]),
      this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_member_warnings WHERE guild_id = $1 AND user_id = $2", [guildId, userId]),
    ]);
    return { warnings: rows.rows.map(toWarning), activePoints: Number(active.rows[0]?.points ?? 0), totalCount: Number(count.rows[0]?.count ?? 0) };
  }

  public async remove(guildId: string, id: number, removedBy: string): Promise<StoredWarning | null> {
    const result = await this.pool.query<WarningRow>(
      `UPDATE bot_member_warnings SET removed_at = NOW(), removed_by = $3 WHERE guild_id = $1 AND id = $2 AND removed_at IS NULL RETURNING ${COLUMNS}`,
      [guildId, id, removedBy],
    );
    return result.rows[0] ? toWarning(result.rows[0]) : null;
  }
}

export { WarningRepository };
export type { AddedWarning, NewWarning, StoredWarning, WarningHistory, WarningStorage };
