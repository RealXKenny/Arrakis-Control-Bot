import type { Pool } from "pg";

type CaseAction = "warn" | "unwarn" | "timeout" | "kick" | "ban" | "unban";

/** One staff moderation action with the number staff quote it by. */
interface ModerationCase {
  number: number;
  guildId: string;
  action: CaseAction;
  userId: string;
  moderatorId: string;
  reason: string;
  /** What the action adds to the reason, such as a timeout's length. Empty when nothing. */
  detail: string;
  createdAt: Date;
}

type NewModerationCase = Omit<ModerationCase, "number" | "createdAt">;

interface ModerationCaseStorage {
  initialize(): Promise<void>;
  add(entry: NewModerationCase): Promise<ModerationCase>;
  find(guildId: string, number: number): Promise<ModerationCase | null>;
  /** A member's cases, newest first, with how many there are in total. */
  forMember(guildId: string, userId: string, limit: number): Promise<{ cases: ModerationCase[]; total: number }>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_moderation_cases (
  guild_id TEXT NOT NULL,
  case_number INTEGER NOT NULL,
  action TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, case_number)
);
CREATE INDEX IF NOT EXISTS bot_moderation_cases_member_idx ON bot_moderation_cases (guild_id, user_id, case_number DESC);`;

const COLUMNS = "case_number, guild_id, action, user_id, moderator_id, reason, detail, created_at";

interface CaseRow {
  case_number: number;
  guild_id: string;
  action: CaseAction;
  user_id: string;
  moderator_id: string;
  reason: string;
  detail: string;
  created_at: Date;
}

function toCase(row: CaseRow): ModerationCase {
  return {
    number: Number(row.case_number),
    guildId: row.guild_id,
    action: row.action,
    userId: row.user_id,
    moderatorId: row.moderator_id,
    reason: row.reason,
    detail: row.detail,
    createdAt: new Date(row.created_at),
  };
}

/**
 * Case numbers for moderation actions (#128). Numbers count up from 1 in each server. Created by `initialize` only, like
 * the warnings table: new and additive, so a rollback to an older release still starts and ignores it.
 */
class ModerationCaseRepository implements ModerationCaseStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  /** A transaction-scoped advisory lock per server keeps two actions at once from taking the same number. */
  public async add(entry: NewModerationCase): Promise<ModerationCase> {
    const connection = await this.pool.connect();
    let discard = false;
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`moderation-cases:${entry.guildId}`]);
      const inserted = await connection.query<CaseRow>(
        `INSERT INTO bot_moderation_cases (guild_id, case_number, action, user_id, moderator_id, reason, detail)
         SELECT $1, COALESCE(MAX(case_number), 0) + 1, $2, $3, $4, $5, $6 FROM bot_moderation_cases WHERE guild_id = $1
         RETURNING ${COLUMNS}`,
        [entry.guildId, entry.action, entry.userId, entry.moderatorId, entry.reason, entry.detail],
      );
      await connection.query("COMMIT");
      return toCase(inserted.rows[0]!);
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => { discard = true; });
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  public async find(guildId: string, number: number): Promise<ModerationCase | null> {
    const result = await this.pool.query<CaseRow>(`SELECT ${COLUMNS} FROM bot_moderation_cases WHERE guild_id = $1 AND case_number = $2`, [guildId, number]);
    return result.rows[0] ? toCase(result.rows[0]) : null;
  }

  public async forMember(guildId: string, userId: string, limit: number): Promise<{ cases: ModerationCase[]; total: number }> {
    const [rows, count] = await Promise.all([
      this.pool.query<CaseRow>(`SELECT ${COLUMNS} FROM bot_moderation_cases WHERE guild_id = $1 AND user_id = $2 ORDER BY case_number DESC LIMIT $3`, [guildId, userId, limit]),
      this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_moderation_cases WHERE guild_id = $1 AND user_id = $2", [guildId, userId]),
    ]);
    return { cases: rows.rows.map(toCase), total: Number(count.rows[0]?.count ?? 0) };
  }
}

export { ModerationCaseRepository };
export type { CaseAction, ModerationCase, ModerationCaseStorage, NewModerationCase };
