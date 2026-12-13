import { randomInt } from "node:crypto";
import type { Pool } from "pg";

const CREATE_CHAT_AVATARS_TABLE = `CREATE TABLE IF NOT EXISTS bot_chat_avatars (
  player_key TEXT PRIMARY KEY,
  avatar SMALLINT NOT NULL UNIQUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

/**
 * When the player last spoke in relayed chat. Rows from before this column existed start at the upgrade time,
 * so every current icon owner gets a full idle period before their icon can be handed on.
 */
const ADD_LAST_SEEN_COLUMN = "ALTER TABLE bot_chat_avatars ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()";
const CREATE_LAST_SEEN_INDEX = "CREATE INDEX IF NOT EXISTS bot_chat_avatars_last_seen_idx ON bot_chat_avatars (last_seen_at)";

/** How many times a pick is retried when another shard took the same icon at the same moment. */
const ATTEMPTS = 5;

/** A player who has not spoken in relayed chat for this long can lose their icon to a new player once every icon is taken. */
export const CHAT_AVATAR_IDLE_DAYS = 30;

const UNIQUE_VIOLATION = "23505";

export interface ChatAvatarStorage {
  initialize(): Promise<void>;
  /**
   * The player's icon number (1..count). The first time, a random unused icon is picked; when none is unused,
   * the icon of the player who has been quiet longest (at least `CHAT_AVATAR_IDLE_DAYS`) is handed over.
   * Undefined when every icon belongs to a recently active player. Each call also marks the player as seen.
   */
  assign(playerKey: string, count: number): Promise<number | undefined>;
}

/**
 * Remembers which chat relay icon each player has. The table is created by `initialize` only (no numbered
 * migration): it is additive, and a migration would make an automatic rollback refuse to start. The
 * `last_seen_at` column is added the same way; older bot versions ignore it.
 * The UNIQUE avatar column is what keeps one icon to one player, across shards and restarts.
 */
export class ChatAvatarRepository implements ChatAvatarStorage {
  public constructor(
    private readonly pool: Pool,
    private readonly idleDays = CHAT_AVATAR_IDLE_DAYS,
  ) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_CHAT_AVATARS_TABLE);
    await this.pool.query(ADD_LAST_SEEN_COLUMN);
    await this.pool.query(CREATE_LAST_SEEN_INDEX);
  }

  public async assign(playerKey: string, count: number): Promise<number | undefined> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const existing = await this.pool.query<{ avatar: number }>(
        "UPDATE bot_chat_avatars SET last_seen_at=now() WHERE player_key=$1 RETURNING avatar",
        [playerKey],
      );
      if (existing.rows[0]) return Number(existing.rows[0].avatar);
      const used = await this.pool.query<{ avatar: number }>("SELECT avatar FROM bot_chat_avatars WHERE avatar BETWEEN 1 AND $1", [count]);
      const taken = new Set(used.rows.map((row) => Number(row.avatar)));
      const free = Array.from({ length: count }, (_, index) => index + 1).filter((avatar) => !taken.has(avatar));
      if (!free.length) {
        const reclaimed = await this.reclaim(playerKey, count);
        if (reclaimed === "full") return undefined;
        if (reclaimed !== "raced") return reclaimed;
        continue;
      }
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

  /**
   * Hands the longest-idle player's icon to `playerKey` in one statement. The row lock (SKIP LOCKED) keeps two
   * shards from taking the same icon; a unique violation means another shard just gave this player an icon.
   */
  private async reclaim(playerKey: string, count: number): Promise<number | "full" | "raced"> {
    try {
      // Dev note: The sand remembers no footprints after a month. Neither does the icon roster.
      const moved = await this.pool.query<{ avatar: number }>(
        `UPDATE bot_chat_avatars SET player_key=$1, assigned_at=now(), last_seen_at=now()
         WHERE player_key = (
           SELECT player_key FROM bot_chat_avatars
           WHERE avatar BETWEEN 1 AND $2 AND last_seen_at < now() - make_interval(days => $3)
           ORDER BY last_seen_at, avatar
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )
         RETURNING avatar`,
        [playerKey, count, this.idleDays],
      );
      return moved.rows[0] ? Number(moved.rows[0].avatar) : "full";
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === UNIQUE_VIOLATION) return "raced";
      throw error;
    }
  }
}
