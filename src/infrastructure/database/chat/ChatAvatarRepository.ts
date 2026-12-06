import { randomInt } from "node:crypto";
import type { Pool } from "pg";

const CREATE_CHAT_AVATARS_TABLE = `CREATE TABLE IF NOT EXISTS bot_chat_avatars (
  player_key TEXT PRIMARY KEY,
  avatar SMALLINT NOT NULL UNIQUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

/** How many times a pick is retried when another shard took the same icon at the same moment. */
const ATTEMPTS = 5;

export interface ChatAvatarStorage {
  initialize(): Promise<void>;
  /** The player's icon number (1..count), picking a random unused one the first time; undefined when all are taken. */
  assign(playerKey: string, count: number): Promise<number | undefined>;
}

/**
 * Remembers which chat relay icon each player has. The table is created by `initialize` only (no numbered
 * migration): it is new and additive, and a migration would make an automatic rollback refuse to start.
 * The UNIQUE avatar column is what keeps one icon to one player, across shards and restarts.
 */
export class ChatAvatarRepository implements ChatAvatarStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_CHAT_AVATARS_TABLE);
  }

  public async assign(playerKey: string, count: number): Promise<number | undefined> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const existing = await this.pool.query<{ avatar: number }>("SELECT avatar FROM bot_chat_avatars WHERE player_key=$1", [playerKey]);
      if (existing.rows[0]) return Number(existing.rows[0].avatar);
      const used = await this.pool.query<{ avatar: number }>("SELECT avatar FROM bot_chat_avatars WHERE avatar BETWEEN 1 AND $1", [count]);
      const taken = new Set(used.rows.map((row) => Number(row.avatar)));
      const free = Array.from({ length: count }, (_, index) => index + 1).filter((avatar) => !taken.has(avatar));
      if (!free.length) return undefined;
      // Dev note: The sandworm lottery: every unclaimed icon has the same odds.
      const pick = free[randomInt(free.length)]!;
      const inserted = await this.pool.query<{ avatar: number }>(
        "INSERT INTO bot_chat_avatars (player_key, avatar) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING avatar",
        [playerKey, pick],
      );
      if (inserted.rows[0]) return Number(inserted.rows[0].avatar);
    }
    return undefined;
  }
}
