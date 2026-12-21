import type { Pool } from "pg";

/** One sticky message staff set with `/sticky set`. */
interface StoredStickyMessage {
  guildId: string;
  channelId: string;
  content: string;
  /** Member messages needed before the sticky moves back to the bottom. */
  minMessages: number;
  /** The bot's current copy in the channel, or null before the first post. */
  messageId: string | null;
  /** When the bot removes the note (epoch ms); null or missing keeps it until staff remove it. */
  endsAt?: number | null;
}

interface StickyMessageStorage {
  initialize(): Promise<void>;
  list(): Promise<StoredStickyMessage[]>;
  /** Adds or replaces the sticky for a channel; the saved message ID is kept so the old copy can be removed. */
  save(sticky: Omit<StoredStickyMessage, "messageId">, updatedBy: string): Promise<void>;
  setMessageId(channelId: string, messageId: string | null): Promise<void>;
  delete(channelId: string): Promise<boolean>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_sticky_messages (
  channel_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  content TEXT NOT NULL,
  min_messages INTEGER NOT NULL,
  message_id TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE bot_sticky_messages ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ;`;

interface StickyRow {
  guild_id: string;
  channel_id: string;
  content: string;
  min_messages: number;
  message_id: string | null;
  ends_at: Date | null;
}

/**
 * Sticky messages and the ID of each one's current copy. Created by `initialize` only (no numbered migration),
 * like `bot_self_roles`, so a rollback still starts.
 */
class StickyMessageRepository implements StickyMessageStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(): Promise<StoredStickyMessage[]> {
    const result = await this.pool.query<StickyRow>("SELECT guild_id, channel_id, content, min_messages, message_id, ends_at FROM bot_sticky_messages ORDER BY guild_id, channel_id");
    return result.rows.map((row) => ({ guildId: row.guild_id, channelId: row.channel_id, content: row.content, minMessages: row.min_messages, messageId: row.message_id, endsAt: row.ends_at ? row.ends_at.getTime() : null }));
  }

  public async save(sticky: Omit<StoredStickyMessage, "messageId">, updatedBy: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_sticky_messages (channel_id, guild_id, content, min_messages, updated_by, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (channel_id) DO UPDATE SET guild_id = EXCLUDED.guild_id, content = EXCLUDED.content,
         min_messages = EXCLUDED.min_messages, updated_by = EXCLUDED.updated_by, ends_at = EXCLUDED.ends_at, updated_at = NOW()`,
      [sticky.channelId, sticky.guildId, sticky.content, sticky.minMessages, updatedBy, sticky.endsAt ? new Date(sticky.endsAt) : null],
    );
  }

  public async setMessageId(channelId: string, messageId: string | null): Promise<void> {
    await this.pool.query("UPDATE bot_sticky_messages SET message_id = $2 WHERE channel_id = $1", [channelId, messageId]);
  }

  public async delete(channelId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_sticky_messages WHERE channel_id = $1", [channelId]);
    return (result.rowCount ?? 0) > 0;
  }
}

export { StickyMessageRepository, type StickyMessageStorage, type StoredStickyMessage };
