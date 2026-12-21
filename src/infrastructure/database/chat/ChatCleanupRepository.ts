import type { Pool } from "pg";

const CREATE_CHAT_CLEANUPS_TABLE = `CREATE TABLE IF NOT EXISTS bot_chat_cleanups (
  channel_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  finished_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, kind)
)`;

export interface ChatCleanupStorage {
  initialize(): Promise<void>;
  isDone(channelId: string, kind: string): Promise<boolean>;
  markDone(channelId: string, kind: string, removed: number): Promise<void>;
}

/**
 * Remembers which bridge channels already had a one-time cleanup, so it runs once and never again. Created by
 * `initialize` only (no numbered migration), so an automatic rollback to an older release still starts.
 */
export class ChatCleanupRepository implements ChatCleanupStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_CHAT_CLEANUPS_TABLE);
  }

  public async isDone(channelId: string, kind: string): Promise<boolean> {
    const result = await this.pool.query("SELECT 1 FROM bot_chat_cleanups WHERE channel_id=$1 AND kind=$2", [channelId, kind]);
    return (result.rowCount ?? 0) > 0;
  }

  public async markDone(channelId: string, kind: string, removed: number): Promise<void> {
    await this.pool.query(
      "INSERT INTO bot_chat_cleanups (channel_id, kind, removed) VALUES ($1,$2,$3) ON CONFLICT (channel_id, kind) DO UPDATE SET removed=EXCLUDED.removed, finished_at=now()",
      [channelId, kind, removed],
    );
  }
}
