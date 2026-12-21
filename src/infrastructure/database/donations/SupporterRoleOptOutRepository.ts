import type { Pool } from "pg";

/** Members who asked to have the Ko-fi supporter role taken off; the bot never gives it to them again. */
interface SupporterRoleOptOutStorage {
  initialize(): Promise<void>;
  has(userId: string): Promise<boolean>;
  add(userId: string): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_supporter_role_optouts (
  user_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

/** Created by `initialize` only (no numbered migration): new and additive, so a rollback still starts. */
class SupporterRoleOptOutRepository implements SupporterRoleOptOutStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async has(userId: string): Promise<boolean> {
    const result = await this.pool.query("SELECT 1 FROM bot_supporter_role_optouts WHERE user_id = $1", [userId]);
    return (result.rowCount ?? 0) > 0;
  }

  public async add(userId: string): Promise<void> {
    await this.pool.query("INSERT INTO bot_supporter_role_optouts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
  }
}

export { SupporterRoleOptOutRepository, type SupporterRoleOptOutStorage };
