import type { Pool } from "pg";

interface MemberLanguageStorage {
  initialize(): Promise<void>;
  /** The member's last Discord locale (such as `de` or `pt-BR`), or null when the bot has not seen them yet. */
  read(userId: string): Promise<string | null>;
  save(userId: string, locale: string): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_member_locales (
  user_id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

/**
 * Each member's last Discord language, so DMs the bot sends on its own (reminders, upkeep alerts, ticket receipts)
 * use it. Created by `initialize` only (no numbered migration), like `bot_reminders`, so a rollback still starts.
 */
class MemberLanguageRepository implements MemberLanguageStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async read(userId: string): Promise<string | null> {
    const result = await this.pool.query<{ locale: string }>("SELECT locale FROM bot_member_locales WHERE user_id = $1", [userId]);
    return result.rows[0]?.locale ?? null;
  }

  public async save(userId: string, locale: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_member_locales (user_id, locale) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET locale = EXCLUDED.locale, updated_at = NOW()`,
      [userId, locale],
    );
  }
}

export { MemberLanguageRepository, type MemberLanguageStorage };
