import type { Pool } from "pg";

/** A member whose Discord account was too new when they joined, waiting for staff (#80). */
interface NewAccountHold {
  guildId: string;
  userId: string;
  /** The username when they joined, kept for the closed card: a mention of someone who left shows only an ID. */
  username: string;
  heldAt: Date;
  /** When the Discord account was created (from the user ID), shown on the review card. */
  accountCreatedAt: Date;
  /** The review card in the review channel, once it was posted; null when posting failed. */
  reviewChannelId: string | null;
  reviewMessageId: string | null;
}

interface NewAccountReviewStorage {
  initialize(): Promise<void>;
  /** Every member still waiting, oldest first, so holds survive a restart. */
  loadAll(): Promise<NewAccountHold[]>;
  /** Saves a hold, replacing an older one for the same member (they left and joined again). */
  save(hold: NewAccountHold): Promise<void>;
  setReviewMessage(guildId: string, userId: string, channelId: string, messageId: string): Promise<void>;
  /** The removed hold, or null when the member was not held (another staff member was faster). */
  remove(guildId: string, userId: string): Promise<NewAccountHold | null>;
}

// Created by the initializer only (no numbered migration), like the raid mode and warning tables, so a rollback still starts.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_new_account_holds (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  held_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  account_created_at TIMESTAMPTZ NOT NULL,
  review_channel_id TEXT,
  review_message_id TEXT,
  PRIMARY KEY (guild_id, user_id)
);`;

interface HoldRow {
  guild_id: string;
  user_id: string;
  username: string;
  held_at: Date;
  account_created_at: Date;
  review_channel_id: string | null;
  review_message_id: string | null;
}

const COLUMNS = "guild_id, user_id, username, held_at, account_created_at, review_channel_id, review_message_id";

const toHold = (row: HoldRow): NewAccountHold => ({
  guildId: row.guild_id, userId: row.user_id, username: row.username, heldAt: row.held_at, accountCreatedAt: row.account_created_at,
  reviewChannelId: row.review_channel_id, reviewMessageId: row.review_message_id,
});

/** PostgreSQL storage for new account holds (#80). */
class NewAccountReviewRepository implements NewAccountReviewStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async loadAll(): Promise<NewAccountHold[]> {
    const result = await this.pool.query<HoldRow>(`SELECT ${COLUMNS} FROM bot_new_account_holds ORDER BY held_at`);
    return result.rows.map(toHold);
  }

  public async save(hold: NewAccountHold): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_new_account_holds (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET username = EXCLUDED.username, held_at = EXCLUDED.held_at, account_created_at = EXCLUDED.account_created_at,
         review_channel_id = EXCLUDED.review_channel_id, review_message_id = EXCLUDED.review_message_id`,
      [hold.guildId, hold.userId, hold.username, hold.heldAt, hold.accountCreatedAt, hold.reviewChannelId, hold.reviewMessageId],
    );
  }

  public async setReviewMessage(guildId: string, userId: string, channelId: string, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_new_account_holds SET review_channel_id = $3, review_message_id = $4 WHERE guild_id = $1 AND user_id = $2", [guildId, userId, channelId, messageId]);
  }

  public async remove(guildId: string, userId: string): Promise<NewAccountHold | null> {
    const result = await this.pool.query<HoldRow>(`DELETE FROM bot_new_account_holds WHERE guild_id = $1 AND user_id = $2 RETURNING ${COLUMNS}`, [guildId, userId]);
    return result.rows[0] ? toHold(result.rows[0]) : null;
  }
}

export { NewAccountReviewRepository, type NewAccountHold, type NewAccountReviewStorage };
