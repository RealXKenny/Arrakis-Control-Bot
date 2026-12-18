import type { Pool } from "pg";

/** One staff broadcast to every bridged map's game chat (#139), as `/server broadcast action:history` lists it. */
interface GameBroadcastRecord {
  id: number;
  userId: string;
  text: string;
  /** Every map the broadcast was meant for. */
  maps: string[];
  /** The maps whose RabbitMQ publish was confirmed. */
  sentMaps: string[];
  /** The maps whose publish failed or was not confirmed (never resent). */
  failedMaps: string[];
  /** `sending` until the sends finish; a row left in `sending` means the bot stopped mid-broadcast. */
  status: "sending" | "done";
  createdAt: Date;
}

interface GameBroadcastStorage {
  initialize(): Promise<void>;
  /**
   * Records a broadcast before anything is sent, so every line that reaches game chat has a log row even if the bot
   * stops halfway. Resolves the new row's id. A failure here must stop the broadcast.
   */
  start(input: { guildId: string; userId: string; text: string; maps: readonly string[] }): Promise<number>;
  /** Stores which maps took the line and marks the row done. */
  finish(id: number, sentMaps: readonly string[], failedMaps: readonly string[]): Promise<void>;
  /** The newest broadcasts of a server, newest first. */
  recent(guildId: string, limit: number): Promise<GameBroadcastRecord[]>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_game_broadcasts (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  maps TEXT[] NOT NULL,
  sent_maps TEXT[] NOT NULL DEFAULT '{}',
  failed_maps TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS bot_game_broadcasts_guild_created_idx ON bot_game_broadcasts (guild_id, created_at DESC);`;

interface Row {
  id: string;
  user_id: string;
  text: string;
  maps: string[];
  sent_maps: string[];
  failed_maps: string[];
  status: "sending" | "done";
  created_at: Date;
}

/**
 * The log of staff broadcasts to game chat (#139). Rows are written before the first map is sent and finished after
 * the last, so the table is the record of who said what in every game chat. Created by `initialize` only (no numbered
 * migration), like the other bot tables. All statements are parameterized.
 */
class GameBroadcastRepository implements GameBroadcastStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async start(input: { guildId: string; userId: string; text: string; maps: readonly string[] }): Promise<number> {
    const result = await this.pool.query<{ id: string }>(
      "INSERT INTO bot_game_broadcasts (guild_id, user_id, text, maps) VALUES ($1, $2, $3, $4) RETURNING id",
      [input.guildId, input.userId, input.text, [...input.maps]],
    );
    return Number(result.rows[0]!.id);
  }

  public async finish(id: number, sentMaps: readonly string[], failedMaps: readonly string[]): Promise<void> {
    await this.pool.query(
      "UPDATE bot_game_broadcasts SET sent_maps = $2, failed_maps = $3, status = 'done', finished_at = NOW() WHERE id = $1",
      [id, [...sentMaps], [...failedMaps]],
    );
  }

  public async recent(guildId: string, limit: number): Promise<GameBroadcastRecord[]> {
    const result = await this.pool.query<Row>(
      `SELECT id, user_id, text, maps, sent_maps, failed_maps, status, created_at FROM bot_game_broadcasts
       WHERE guild_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [guildId, Math.max(1, Math.min(25, Math.trunc(limit)))],
    );
    return result.rows.map((row) => ({
      id: Number(row.id),
      userId: row.user_id,
      text: row.text,
      maps: row.maps,
      sentMaps: row.sent_maps,
      failedMaps: row.failed_maps,
      status: row.status,
      createdAt: row.created_at,
    }));
  }
}

export { GameBroadcastRepository, type GameBroadcastRecord, type GameBroadcastStorage };
