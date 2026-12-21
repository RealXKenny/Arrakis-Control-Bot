import type { Pool } from "pg";

/** A ban the bot made with `/moderation ban` (#54), which its member may appeal. One row per member: the latest ban. */
interface AppealableBan {
  guildId: string;
  userId: string;
  reason: string;
  bannedBy: string;
  bannedAt: Date;
}

type BanAppealStatus = "pending" | "accepted" | "declined";

interface BanAppeal {
  id: number;
  guildId: string;
  userId: string;
  /** The ban this appeal is about, so a later ban starts with a clean slate. */
  bannedAt: Date;
  answer: string;
  status: BanAppealStatus;
  messageId: string | null;
  createdAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
}

interface BanAppealStorage {
  initialize(): Promise<void>;
  /** Records (or replaces) the member's ban, so it can be appealed. */
  recordBan(ban: Omit<AppealableBan, "bannedAt">): Promise<AppealableBan>;
  ban(guildId: string, userId: string): Promise<AppealableBan | null>;
  /** Appeals for one ban, newest first. */
  appeals(guildId: string, userId: string, bannedAt: Date): Promise<BanAppeal[]>;
  /** Every appeal the member made in this server, for the staff card. */
  countAppeals(guildId: string, userId: string): Promise<number>;
  /** Adds a pending appeal; null when the member already has one waiting (one at a time, enforced by the database). */
  create(appeal: { guildId: string; userId: string; bannedAt: Date; answer: string }): Promise<BanAppeal | null>;
  setMessage(id: number, messageId: string): Promise<void>;
  /** Removes an appeal that could not be posted, so the member can try again. */
  discard(id: number): Promise<void>;
  get(id: number): Promise<BanAppeal | null>;
  /** Decides a pending appeal; null when it was already decided (another staff member was first). */
  decide(id: number, status: Exclude<BanAppealStatus, "pending">, decidedBy: string): Promise<BanAppeal | null>;
  /** Puts an accepted appeal back to pending when the unban failed, so staff can try again. */
  reopen(id: number): Promise<void>;
}

// Created by the initializer (no numbered migration), like the other feature tables. The partial unique index is the
// "one appeal waiting at a time" rule, so two presses of Send can never post two appeals.
const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS bot_appealable_bans (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    banned_by TEXT NOT NULL,
    banned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id, user_id)
  );`,
  `CREATE TABLE IF NOT EXISTS bot_ban_appeals (
    id BIGSERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    banned_at TIMESTAMPTZ NOT NULL,
    answer TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
    message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_by TEXT,
    decided_at TIMESTAMPTZ
  );`,
  "CREATE UNIQUE INDEX IF NOT EXISTS bot_ban_appeals_one_pending ON bot_ban_appeals (guild_id, user_id) WHERE status = 'pending';",
  "CREATE INDEX IF NOT EXISTS bot_ban_appeals_member ON bot_ban_appeals (guild_id, user_id, banned_at);",
];

const APPEAL_COLUMNS = "id, guild_id, user_id, banned_at, answer, status, message_id, created_at, decided_by, decided_at";

interface AppealRow {
  id: string;
  guild_id: string;
  user_id: string;
  banned_at: Date;
  answer: string;
  status: BanAppealStatus;
  message_id: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
}

interface BanRow {
  guild_id: string;
  user_id: string;
  reason: string;
  banned_by: string;
  banned_at: Date;
}

const toAppeal = (row: AppealRow): BanAppeal => ({
  id: Number(row.id),
  guildId: row.guild_id,
  userId: row.user_id,
  bannedAt: row.banned_at,
  answer: row.answer,
  status: row.status,
  messageId: row.message_id,
  createdAt: row.created_at,
  decidedBy: row.decided_by,
  decidedAt: row.decided_at,
});

const toBan = (row: BanRow): AppealableBan => ({ guildId: row.guild_id, userId: row.user_id, reason: row.reason, bannedBy: row.banned_by, bannedAt: row.banned_at });

class BanAppealRepository implements BanAppealStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    for (const statement of CREATE_TABLES) await this.pool.query(statement);
  }

  public async recordBan(ban: Omit<AppealableBan, "bannedAt">): Promise<AppealableBan> {
    const result = await this.pool.query<BanRow>(
      // Milliseconds only: `banned_at` travels through a JavaScript Date (millisecond precision) and is compared for
      // equality in `appeals()`, so a microsecond part would make the ban's own appeals unfindable.
      `INSERT INTO bot_appealable_bans (guild_id, user_id, reason, banned_by, banned_at) VALUES ($1, $2, $3, $4, date_trunc('milliseconds', NOW()))
       ON CONFLICT (guild_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, banned_at = EXCLUDED.banned_at
       RETURNING guild_id, user_id, reason, banned_by, banned_at`,
      [ban.guildId, ban.userId, ban.reason, ban.bannedBy],
    );
    return toBan(result.rows[0]!);
  }

  public async ban(guildId: string, userId: string): Promise<AppealableBan | null> {
    const result = await this.pool.query<BanRow>("SELECT guild_id, user_id, reason, banned_by, banned_at FROM bot_appealable_bans WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
    return result.rows[0] ? toBan(result.rows[0]) : null;
  }

  public async appeals(guildId: string, userId: string, bannedAt: Date): Promise<BanAppeal[]> {
    const result = await this.pool.query<AppealRow>(
      `SELECT ${APPEAL_COLUMNS} FROM bot_ban_appeals WHERE guild_id = $1 AND user_id = $2 AND banned_at = $3 ORDER BY created_at DESC, id DESC`,
      [guildId, userId, bannedAt],
    );
    return result.rows.map(toAppeal);
  }

  public async countAppeals(guildId: string, userId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*) AS count FROM bot_ban_appeals WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async create(appeal: { guildId: string; userId: string; bannedAt: Date; answer: string }): Promise<BanAppeal | null> {
    const result = await this.pool.query<AppealRow>(
      `INSERT INTO bot_ban_appeals (guild_id, user_id, banned_at, answer) VALUES ($1, $2, $3, $4)
       ON CONFLICT (guild_id, user_id) WHERE status = 'pending' DO NOTHING RETURNING ${APPEAL_COLUMNS}`,
      [appeal.guildId, appeal.userId, appeal.bannedAt, appeal.answer],
    );
    return result.rows[0] ? toAppeal(result.rows[0]) : null;
  }

  public async setMessage(id: number, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_ban_appeals SET message_id = $2 WHERE id = $1", [id, messageId]);
  }

  public async discard(id: number): Promise<void> {
    await this.pool.query("DELETE FROM bot_ban_appeals WHERE id = $1 AND status = 'pending'", [id]);
  }

  public async get(id: number): Promise<BanAppeal | null> {
    const result = await this.pool.query<AppealRow>(`SELECT ${APPEAL_COLUMNS} FROM bot_ban_appeals WHERE id = $1`, [id]);
    return result.rows[0] ? toAppeal(result.rows[0]) : null;
  }

  public async decide(id: number, status: Exclude<BanAppealStatus, "pending">, decidedBy: string): Promise<BanAppeal | null> {
    const result = await this.pool.query<AppealRow>(
      `UPDATE bot_ban_appeals SET status = $2, decided_by = $3, decided_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING ${APPEAL_COLUMNS}`,
      [id, status, decidedBy],
    );
    return result.rows[0] ? toAppeal(result.rows[0]) : null;
  }

  public async reopen(id: number): Promise<void> {
    await this.pool.query("UPDATE bot_ban_appeals SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = $1 AND status = 'accepted'", [id]);
  }
}

export { BanAppealRepository, type AppealableBan, type BanAppeal, type BanAppealStatus, type BanAppealStorage };
