import type { Pool } from "pg";

/** The results post the bot made for one dashboard event (#135). */
interface ResultsPost {
  eventId: string;
  channelId: string;
  /** Null while the post is being sent (or after a crash mid-send, until `releaseStale` frees it). */
  messageId: string | null;
  /** The dashboard results revision the post shows. */
  revision: string;
}

interface EventResultsStorage {
  initialize(): Promise<void>;
  find(eventId: string): Promise<ResultsPost | null>;
  /** Claims the first post for an event. Resolves false when a row already exists (here, earlier or another process). */
  claim(post: Omit<ResultsPost, "messageId">): Promise<boolean>;
  setMessage(eventId: string, channelId: string, messageId: string): Promise<void>;
  /** Gives a first-post claim back after Discord refused it, so the next poll tries again. */
  release(eventId: string): Promise<void>;
  /**
   * Moves a posted row from one revision to the next. Resolves false when the row no longer shows `from` (another
   * process already took this change), so each change is edited once.
   */
  claimRevision(eventId: string, from: string, to: string): Promise<boolean>;
  /** Frees first-post claims that never got a message (a crash between claim and send), older than this. */
  releaseStale(before: Date): Promise<void>;
  /** Deletes rows not changed since this, so the table stays small. */
  prune(before: Date): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_event_results_posts (
  event_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  revision TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

interface ResultsRow {
  event_id: string;
  channel_id: string;
  message_id: string | null;
  revision: string;
}

/**
 * Event results posts (#135), one row per dashboard event, created by `initialize` only (no numbered migration) like the
 * other bot tables, e.g. `bot_event_check_ins`. The row is the claim that makes the first post happen once and the
 * record of which results revision the post shows. Dropping the table only means results still in the dashboard's feed
 * (changed in the last 14 days) are posted again.
 */
class EventResultsRepository implements EventResultsStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async find(eventId: string): Promise<ResultsPost | null> {
    const result = await this.pool.query<ResultsRow>(
      "SELECT event_id, channel_id, message_id, revision FROM bot_event_results_posts WHERE event_id = $1",
      [eventId],
    );
    const row = result.rows[0];
    return row ? { eventId: row.event_id, channelId: row.channel_id, messageId: row.message_id, revision: row.revision } : null;
  }

  public async claim(post: Omit<ResultsPost, "messageId">): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO bot_event_results_posts (event_id, channel_id, revision) VALUES ($1, $2, $3)
       ON CONFLICT (event_id) DO NOTHING`,
      [post.eventId, post.channelId, post.revision],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async setMessage(eventId: string, channelId: string, messageId: string): Promise<void> {
    await this.pool.query(
      "UPDATE bot_event_results_posts SET channel_id = $2, message_id = $3, updated_at = NOW() WHERE event_id = $1",
      [eventId, channelId, messageId],
    );
  }

  public async release(eventId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_event_results_posts WHERE event_id = $1 AND message_id IS NULL", [eventId]);
  }

  public async claimRevision(eventId: string, from: string, to: string): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE bot_event_results_posts SET revision = $3, updated_at = NOW()
       WHERE event_id = $1 AND revision = $2 AND message_id IS NOT NULL`,
      [eventId, from, to],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async releaseStale(before: Date): Promise<void> {
    await this.pool.query("DELETE FROM bot_event_results_posts WHERE message_id IS NULL AND created_at < $1", [before]);
  }

  public async prune(before: Date): Promise<void> {
    await this.pool.query("DELETE FROM bot_event_results_posts WHERE updated_at < $1", [before]);
  }
}

export { EventResultsRepository, type EventResultsStorage, type ResultsPost };
