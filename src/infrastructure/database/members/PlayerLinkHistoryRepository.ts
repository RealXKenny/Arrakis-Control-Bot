import type { Pool } from "pg";

/**
 * What happened to a member's character link:
 * - `linked`: a verification code was accepted and the member had no link before (as far as the bot knows).
 * - `switched`: a verification code moved an existing link from `previousName` to `characterName` (#65).
 * - `unlinked`: the member pressed Unlink; `characterName` is the last character the bot saw linked, if known.
 */
type PlayerLinkEvent = "linked" | "switched" | "unlinked";

interface PlayerLinkHistoryEntry {
  event: PlayerLinkEvent;
  characterName: string | null;
  previousName: string | null;
  at: Date;
}

interface PlayerLinkHistoryStorage {
  initialize(): Promise<void>;
  /** Adds one entry and drops the member's oldest entries past {@link HISTORY_KEEP}. */
  add(userId: string, entry: Omit<PlayerLinkHistoryEntry, "at">): Promise<void>;
  /** Newest first, at most `limit` entries. */
  recent(userId: string, limit: number): Promise<PlayerLinkHistoryEntry[]>;
}

/** Entries kept per member. Staff only ever see the newest few; older rows are dropped on the next write. */
const HISTORY_KEEP = 25;
/** Character names are capped like the Console-supplied names in the adapter client. */
const MAX_NAME_LENGTH = 64;

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_player_link_history (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('linked', 'switched', 'unlinked')),
  character_name TEXT,
  previous_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_player_link_history_user_idx ON bot_player_link_history (user_id, created_at DESC, id DESC);`;

/**
 * Link history for staff (#65 "Staff can see the link history"), shown in the staff part of `/userinfo`.
 *
 * Unlike `bot_player_link_records` (#112), this table stores character names: a history of which characters a
 * Discord account was linked to is the point of the feature. Only staff can read it, through `/userinfo`, which
 * answers them privately. Rows are capped per member so the table cannot grow without bound.
 *
 * Only links made through the bot are recorded. Links made on the dashboard, or before 2.1.1, have no entry until the
 * member links, switches or unlinks through the bot.
 *
 * Created by `initialize` only (no numbered migration), like `bot_player_link_records`, so a rollback still starts.
 */
class PlayerLinkHistoryRepository implements PlayerLinkHistoryStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async add(userId: string, entry: Omit<PlayerLinkHistoryEntry, "at">): Promise<void> {
    const name = (value: string | null) => (value ? value.trim().slice(0, MAX_NAME_LENGTH) || null : null);
    // One statement: insert, then trim the member's history to the newest HISTORY_KEEP rows. The trim reads the
    // table as it was before the insert, so it keeps HISTORY_KEEP - 1 old rows plus the new one.
    await this.pool.query(
      `WITH added AS (
         INSERT INTO bot_player_link_history (user_id, event, character_name, previous_name) VALUES ($1, $2, $3, $4)
       )
       DELETE FROM bot_player_link_history WHERE id IN (
         SELECT id FROM bot_player_link_history WHERE user_id = $1 ORDER BY created_at DESC, id DESC OFFSET $5
       )`,
      [userId, entry.event, name(entry.characterName), name(entry.previousName), HISTORY_KEEP - 1],
    );
  }

  public async recent(userId: string, limit: number): Promise<PlayerLinkHistoryEntry[]> {
    const result = await this.pool.query<{ event: PlayerLinkEvent; character_name: string | null; previous_name: string | null; created_at: Date }>(
      `SELECT event, character_name, previous_name, created_at FROM bot_player_link_history
       WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [userId, limit],
    );
    return result.rows.map((row) => ({ event: row.event, characterName: row.character_name, previousName: row.previous_name, at: row.created_at }));
  }
}

export { HISTORY_KEEP, PlayerLinkHistoryRepository, type PlayerLinkEvent, type PlayerLinkHistoryEntry, type PlayerLinkHistoryStorage };
