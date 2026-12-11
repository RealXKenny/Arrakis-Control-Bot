import type { Pool } from "pg";

/**
 * One Funcom patch notes article the bot has seen in a channel. `threadId` is null for articles it decided not to
 * post (older ones it found on its first check, or test client notes while those are off), so they are never posted.
 */
interface PatchNotesRecord {
  channelId: string;
  postId: string;
  threadId: string | null;
  contentHash: string;
  /** Section headings the post had when it was last posted or edited, to tell members what Funcom added. */
  sections: readonly string[];
}

interface PatchNotesStorage {
  initialize(): Promise<void>;
  records(channelId: string): Promise<PatchNotesRecord[]>;
  save(record: PatchNotesRecord): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_patch_note_posts (
  channel_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  thread_id TEXT,
  content_hash TEXT NOT NULL,
  sections JSONB NOT NULL DEFAULT '[]'::jsonb,
  posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, post_id)
);`;

/**
 * Created by `initialize` only (no numbered migration), like the guide post tables: new and additive, so an automatic
 * rollback to an older release still starts.
 */
class PatchNotesRepository implements PatchNotesStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async records(channelId: string): Promise<PatchNotesRecord[]> {
    const result = await this.pool.query<{ channel_id: string; post_id: string; thread_id: string | null; content_hash: string; sections: unknown }>(
      "SELECT channel_id, post_id, thread_id, content_hash, sections FROM bot_patch_note_posts WHERE channel_id = $1",
      [channelId],
    );
    return result.rows.map((row) => ({
      channelId: row.channel_id,
      postId: row.post_id,
      threadId: row.thread_id,
      contentHash: row.content_hash,
      sections: Array.isArray(row.sections) ? row.sections.filter((section): section is string => typeof section === "string") : [],
    }));
  }

  public async save(record: PatchNotesRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_patch_note_posts (channel_id, post_id, thread_id, content_hash, sections) VALUES ($1,$2,$3,$4,$5::jsonb)
       ON CONFLICT (channel_id, post_id) DO UPDATE SET thread_id = EXCLUDED.thread_id, content_hash = EXCLUDED.content_hash,
         sections = EXCLUDED.sections, updated_at = NOW()`,
      [record.channelId, record.postId, record.threadId, record.contentHash, JSON.stringify(record.sections)],
    );
  }
}

export { PatchNotesRepository };
export type { PatchNotesRecord, PatchNotesStorage };
