import type { Pool } from "pg";

/** Most saved answers per server; autocomplete shows 25 at a time. */
const MAX_ANSWERS = 100;

interface CannedAnswerStorage {
  initialize(): Promise<void>;
  /** Creates or replaces an answer; "full" when the server already holds the most allowed. */
  save(guildId: string, name: string, body: string, userId: string): Promise<"saved" | "full">;
  get(guildId: string, name: string): Promise<string | null>;
  remove(guildId: string, name: string): Promise<boolean>;
  names(guildId: string): Promise<string[]>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_canned_answers (
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, name)
);`;

/** Staff's saved replies (#215). Created by `initialize` only, so a rollback still starts and ignores the table. */
class CannedAnswerRepository implements CannedAnswerStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async save(guildId: string, name: string, body: string, userId: string): Promise<"saved" | "full"> {
    const result = await this.pool.query(
      `INSERT INTO bot_canned_answers (guild_id, name, body, updated_by)
       SELECT $1, $2, $3, $4 WHERE (SELECT COUNT(*) FROM bot_canned_answers WHERE guild_id = $1 AND name <> $2) < $5
       ON CONFLICT (guild_id, name) DO UPDATE SET body = EXCLUDED.body, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [guildId, name, body, userId, MAX_ANSWERS],
    );
    return result.rowCount ? "saved" : "full";
  }

  public async get(guildId: string, name: string): Promise<string | null> {
    const result = await this.pool.query<{ body: string }>("SELECT body FROM bot_canned_answers WHERE guild_id = $1 AND name = $2", [guildId, name]);
    return result.rows[0]?.body ?? null;
  }

  public async remove(guildId: string, name: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_canned_answers WHERE guild_id = $1 AND name = $2", [guildId, name]);
    return Boolean(result.rowCount);
  }

  public async names(guildId: string): Promise<string[]> {
    const result = await this.pool.query<{ name: string }>("SELECT name FROM bot_canned_answers WHERE guild_id = $1 ORDER BY name", [guildId]);
    return result.rows.map((row) => row.name);
  }
}

export { CannedAnswerRepository, MAX_ANSWERS };
export type { CannedAnswerStorage };
