import type { Pool } from "pg";

/** When a member linked their character through the bot, and when staff last saw the link confirmed by the Console. */
interface PlayerLinkRecord {
  linkedAt: Date | null;
  checkedAt: Date | null;
}

interface PlayerLinkRecordStorage {
  initialize(): Promise<void>;
  read(userId: string): Promise<PlayerLinkRecord | null>;
  /** A verification code was accepted: the link starts now. */
  linked(userId: string): Promise<void>;
  /** The Console confirmed the link is still in place (a staff /userinfo read). Keeps the link time. */
  checked(userId: string): Promise<void>;
  /** The member unlinked, or the Console no longer reports a link. */
  remove(userId: string): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_player_link_records (
  user_id TEXT PRIMARY KEY,
  linked_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ
);`;

/**
 * Link times for `/userinfo` link status (#112). The Console keeps its own link time but does not return it through
 * the Discord adapter, so the bot records the moment a verification code is accepted. Only Discord user ids and two
 * times are stored: never the character name or Console ids, which are read live from the Console. Links made before
 * this table existed, or on the dashboard, have no link time until they are linked again through the bot.
 *
 * Created by `initialize` only (no numbered migration), like `bot_member_locales`, so a rollback still starts.
 */
class PlayerLinkRecordRepository implements PlayerLinkRecordStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async read(userId: string): Promise<PlayerLinkRecord | null> {
    const result = await this.pool.query<{ linked_at: Date | null; checked_at: Date | null }>(
      "SELECT linked_at, checked_at FROM bot_player_link_records WHERE user_id = $1",
      [userId],
    );
    const row = result.rows[0];
    return row ? { linkedAt: row.linked_at, checkedAt: row.checked_at } : null;
  }

  public async linked(userId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_player_link_records (user_id, linked_at, checked_at) VALUES ($1, NOW(), NOW())
       ON CONFLICT (user_id) DO UPDATE SET linked_at = NOW(), checked_at = NOW()`,
      [userId],
    );
  }

  public async checked(userId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_player_link_records (user_id, checked_at) VALUES ($1, NOW())
       ON CONFLICT (user_id) DO UPDATE SET checked_at = NOW()`,
      [userId],
    );
  }

  public async remove(userId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_player_link_records WHERE user_id = $1", [userId]);
  }
}

export { PlayerLinkRecordRepository, type PlayerLinkRecord, type PlayerLinkRecordStorage };
