import type { Pool } from "pg";

/** One Check in post the bot made (#105). */
interface CheckInPost {
  eventId: string;
  channelId: string;
  messageId: string | null;
  title: string;
  closesAt: Date;
}

interface EventCheckInStorage {
  initialize(): Promise<void>;
  /** Claims the post for an event. Resolves false when it was already claimed (here, earlier or by another process). */
  claim(post: Omit<CheckInPost, "messageId">): Promise<boolean>;
  setMessage(eventId: string, messageId: string): Promise<void>;
  /** Gives a claim back after Discord refused the post, so the next poll tries again. */
  release(eventId: string): Promise<void>;
  /** Marks posts whose check-in ended as closed and returns them, so each is closed once even with several shards. */
  claimEnded(now: Date, limit: number): Promise<CheckInPost[]>;
  /** Deletes closed rows older than this, so the table stays small. */
  prune(before: Date): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_event_check_ins (
  event_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  title TEXT NOT NULL,
  closes_at TIMESTAMPTZ NOT NULL,
  closed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_event_check_ins_open_idx ON bot_event_check_ins (closes_at) WHERE closed = FALSE;`;

interface CheckInRow {
  event_id: string;
  channel_id: string;
  message_id: string | null;
  title: string;
  closes_at: Date;
}

/**
 * Event check-in posts (#105), one row per dashboard event, created by `initialize` only (no numbered migration) like the
 * other bot tables. The row is the claim that makes the post happen once; dropping the table only means an event whose
 * check-in is still open is posted again.
 */
class EventCheckInRepository implements EventCheckInStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async claim(post: Omit<CheckInPost, "messageId">): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO bot_event_check_ins (event_id, channel_id, title, closes_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (event_id) DO NOTHING`,
      [post.eventId, post.channelId, post.title, post.closesAt],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async setMessage(eventId: string, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_event_check_ins SET message_id = $2 WHERE event_id = $1", [eventId, messageId]);
  }

  public async release(eventId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_event_check_ins WHERE event_id = $1 AND message_id IS NULL", [eventId]);
  }

  public async claimEnded(now: Date, limit: number): Promise<CheckInPost[]> {
    const result = await this.pool.query<CheckInRow>(
      `UPDATE bot_event_check_ins SET closed = TRUE
       WHERE event_id IN (
         SELECT event_id FROM bot_event_check_ins WHERE closed = FALSE AND closes_at <= $1
         ORDER BY closes_at LIMIT $2 FOR UPDATE SKIP LOCKED
       )
       RETURNING event_id, channel_id, message_id, title, closes_at`,
      [now, limit],
    );
    return result.rows.map((row) => ({ eventId: row.event_id, channelId: row.channel_id, messageId: row.message_id, title: row.title, closesAt: row.closes_at }));
  }

  public async prune(before: Date): Promise<void> {
    await this.pool.query("DELETE FROM bot_event_check_ins WHERE closed = TRUE AND closes_at < $1", [before]);
  }
}

export { EventCheckInRepository, type CheckInPost, type EventCheckInStorage };
