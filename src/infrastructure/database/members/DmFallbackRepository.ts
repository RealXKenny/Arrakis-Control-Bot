import type { Pool } from "pg";

/** Per-member state for channel notices when a DM cannot be delivered (#116). */
interface DmFallbackStorage {
  initialize(): Promise<void>;
  /**
   * Takes the member's one notice for the current window. Resolves true when a notice may be posted now: notices are
   * on for the member and none was taken since `since`. Atomic, so two shards or two failed DMs at the same moment
   * cannot both post.
   */
  claim(userId: string, now: Date, since: Date): Promise<boolean>;
  /** Whether the member wants channel notices. Members with no row have them on. */
  enabled(userId: string): Promise<boolean>;
  /** Turns the member's channel notices on or off. */
  setEnabled(userId: string, enabled: boolean): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_dm_fallbacks (
  user_id TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_notice_at TIMESTAMPTZ
);`;

/**
 * Channel notices for closed DMs (#116). Stores only a Discord user id, the member's on/off choice and the time of
 * their last notice: never what the DM was about. Created by `initialize` only (no numbered migration), like the other
 * bot tables, so a rollback still starts; dropping the table only resets everyone to "on" with no recent notice.
 */
class DmFallbackRepository implements DmFallbackStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async claim(userId: string, now: Date, since: Date): Promise<boolean> {
    // A new member gets a row with the notice taken. An existing row is only updated (and returned) when notices are
    // on and the last one is older than the window; otherwise the WHERE fails and nothing is returned.
    const result = await this.pool.query(
      `INSERT INTO bot_dm_fallbacks (user_id, last_notice_at) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET last_notice_at = EXCLUDED.last_notice_at
       WHERE bot_dm_fallbacks.enabled AND (bot_dm_fallbacks.last_notice_at IS NULL OR bot_dm_fallbacks.last_notice_at <= $3)
       RETURNING user_id`,
      [userId, now, since],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async enabled(userId: string): Promise<boolean> {
    const result = await this.pool.query<{ enabled: boolean }>("SELECT enabled FROM bot_dm_fallbacks WHERE user_id = $1", [userId]);
    return result.rows[0]?.enabled ?? true;
  }

  public async setEnabled(userId: string, enabled: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_dm_fallbacks (user_id, enabled) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
      [userId, enabled],
    );
  }
}

export { DmFallbackRepository, type DmFallbackStorage };
