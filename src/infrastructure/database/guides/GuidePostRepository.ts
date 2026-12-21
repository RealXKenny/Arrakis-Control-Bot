import type { Pool } from "pg";

/** One guide the bot posted in a guide forum. */
interface GuidePost {
  channelId: string;
  slug: string;
  threadId: string;
  contentHash: string;
}

/**
 * `posted`: posted by an older release, possibly as a link-only outline; `written`: posted as a full guide;
 * `covered`: a written guide is based on it; `skipped`: not posted (too short, left out, or no full guide came out).
 */
type GuideSourceState = "queued" | "posted" | "written" | "covered" | "skipped";

/** A guide page the scout found on the web. */
interface GuideSource {
  url: string;
  title: string;
  topic: string;
  state: GuideSourceState;
}

interface GuidePostStorage {
  initialize(): Promise<void>;
  posts(channelId: string): Promise<GuidePost[]>;
  savePost(post: GuidePost): Promise<void>;
  deletePost(channelId: string, slug: string): Promise<void>;
  /** Sources already known, whatever their state, so a page is only ever looked at once. */
  knownSources(): Promise<Set<string>>;
  addSources(sources: readonly GuideSource[]): Promise<void>;
  /** Every source with its state. */
  sourceStates(): Promise<Map<string, GuideSourceState>>;
  queuedSources(limit: number): Promise<GuideSource[]>;
  setSourceState(url: string, state: GuideSourceState): Promise<void>;
}

const CREATE_TABLES = `CREATE TABLE IF NOT EXISTS bot_guide_posts (
  channel_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, slug)
);
CREATE TABLE IF NOT EXISTS bot_guide_sources (
  url TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  state TEXT NOT NULL,
  found_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_guide_sources_queue_idx ON bot_guide_sources (state, found_at);`;

/**
 * Created by `initialize` only (no numbered migration), like the reminders and giveaways tables: new and additive,
 * so an automatic rollback to an older release still starts.
 */
class GuidePostRepository implements GuidePostStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  public async posts(channelId: string): Promise<GuidePost[]> {
    const result = await this.pool.query<{ channel_id: string; slug: string; thread_id: string; content_hash: string }>(
      "SELECT channel_id, slug, thread_id, content_hash FROM bot_guide_posts WHERE channel_id = $1",
      [channelId],
    );
    return result.rows.map((row) => ({ channelId: row.channel_id, slug: row.slug, threadId: row.thread_id, contentHash: row.content_hash }));
  }

  public async savePost(post: GuidePost): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_guide_posts (channel_id, slug, thread_id, content_hash) VALUES ($1,$2,$3,$4)
       ON CONFLICT (channel_id, slug) DO UPDATE SET thread_id = EXCLUDED.thread_id, content_hash = EXCLUDED.content_hash, updated_at = NOW()`,
      [post.channelId, post.slug, post.threadId, post.contentHash],
    );
  }

  public async deletePost(channelId: string, slug: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_guide_posts WHERE channel_id = $1 AND slug = $2", [channelId, slug]);
  }

  public async sourceStates(): Promise<Map<string, GuideSourceState>> {
    const result = await this.pool.query<{ url: string; state: GuideSourceState }>("SELECT url, state FROM bot_guide_sources");
    return new Map(result.rows.map((row) => [row.url, row.state]));
  }

  public async knownSources(): Promise<Set<string>> {
    const result = await this.pool.query<{ url: string }>("SELECT url FROM bot_guide_sources");
    return new Set(result.rows.map((row) => row.url));
  }

  public async addSources(sources: readonly GuideSource[]): Promise<void> {
    for (const source of sources) {
      await this.pool.query(
        "INSERT INTO bot_guide_sources (url, title, topic, state) VALUES ($1,$2,$3,$4) ON CONFLICT (url) DO NOTHING",
        [source.url, source.title, source.topic, source.state],
      );
    }
  }

  public async queuedSources(limit: number): Promise<GuideSource[]> {
    const result = await this.pool.query<GuideSource>(
      "SELECT url, title, topic, state FROM bot_guide_sources WHERE state = 'queued' ORDER BY found_at, url LIMIT $1",
      [limit],
    );
    return result.rows;
  }

  public async setSourceState(url: string, state: GuideSourceState): Promise<void> {
    await this.pool.query("UPDATE bot_guide_sources SET state = $2, updated_at = NOW() WHERE url = $1", [url, state]);
  }
}

export { GuidePostRepository };
export type { GuidePost, GuidePostStorage, GuideSource, GuideSourceState };
