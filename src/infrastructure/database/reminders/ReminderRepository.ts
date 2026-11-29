import type { Pool } from "pg";

interface Reminder {
  id: number;
  guildId: string;
  channelId: string;
  userId: string;
  text: string;
  dueAt: Date;
  createdAt: Date;
  private: boolean;
}

interface NewReminder { guildId: string; channelId: string; userId: string; text: string; dueAt: Date; private: boolean }

interface ReminderStorage {
  initialize(): Promise<void>;
  create(reminder: NewReminder): Promise<Reminder>;
  countPending(guildId: string, userId: string): Promise<number>;
  listPending(guildId: string, userId: string, limit: number): Promise<Reminder[]>;
  cancel(guildId: string, userId: string, id: number): Promise<boolean>;
  cancelAll(guildId: string, userId: string): Promise<number>;
  /** Removes and returns due reminders, so each one is delivered at most once even with several shards. */
  claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Reminder[]>;
}

interface ReminderRow { id: string; guild_id: string; channel_id: string; user_id: string; text: string; due_at: Date; created_at: Date; private: boolean }

const COLUMNS = "id, guild_id, channel_id, user_id, text, due_at, created_at, private";

function toReminder(row: ReminderRow): Reminder {
  return { id: Number(row.id), guildId: row.guild_id, channelId: row.channel_id, userId: row.user_id, text: row.text, dueAt: new Date(row.due_at), createdAt: new Date(row.created_at), private: row.private };
}

const CREATE_REMINDERS_TABLE = `CREATE TABLE IF NOT EXISTS bot_reminders (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  private BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS bot_reminders_due_idx ON bot_reminders (due_at);
CREATE INDEX IF NOT EXISTS bot_reminders_user_idx ON bot_reminders (guild_id, user_id, due_at);`;

/**
 * The table is created by `initialize` only (no numbered migration): it is new and additive, and a
 * migration would make an automatic rollback to an older release refuse to start (SchemaTooNewError).
 */
class ReminderRepository implements ReminderStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_REMINDERS_TABLE);
  }

  public async create(reminder: NewReminder): Promise<Reminder> {
    const result = await this.pool.query<ReminderRow>(
      `INSERT INTO bot_reminders (guild_id, channel_id, user_id, text, due_at, private) VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${COLUMNS}`,
      [reminder.guildId, reminder.channelId, reminder.userId, reminder.text, reminder.dueAt, reminder.private],
    );
    return toReminder(result.rows[0]);
  }

  public async countPending(guildId: string, userId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_reminders WHERE guild_id=$1 AND user_id=$2", [guildId, userId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async listPending(guildId: string, userId: string, limit: number): Promise<Reminder[]> {
    const result = await this.pool.query<ReminderRow>(`SELECT ${COLUMNS} FROM bot_reminders WHERE guild_id=$1 AND user_id=$2 ORDER BY due_at, id LIMIT $3`, [guildId, userId, limit]);
    return result.rows.map(toReminder);
  }

  public async cancel(guildId: string, userId: string, id: number): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_reminders WHERE guild_id=$1 AND user_id=$2 AND id=$3", [guildId, userId, id]);
    return (result.rowCount ?? 0) > 0;
  }

  public async cancelAll(guildId: string, userId: string): Promise<number> {
    const result = await this.pool.query("DELETE FROM bot_reminders WHERE guild_id=$1 AND user_id=$2", [guildId, userId]);
    return result.rowCount ?? 0;
  }

  public async claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Reminder[]> {
    if (!guildIds.length) return [];
    const result = await this.pool.query<ReminderRow>(
      `DELETE FROM bot_reminders WHERE id IN (
         SELECT id FROM bot_reminders WHERE due_at <= $1 AND guild_id = ANY($2::text[]) ORDER BY due_at LIMIT $3 FOR UPDATE SKIP LOCKED
       ) RETURNING ${COLUMNS}`,
      [now, [...guildIds], limit],
    );
    return result.rows.map(toReminder).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  }
}

export { ReminderRepository };
export type { NewReminder, Reminder, ReminderStorage };
