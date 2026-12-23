import type { Pool } from "pg";

interface GiftEntry {
  userId: string;
  wishlist: string;
  /** Who this member is giving to; null until the draw. */
  recipientId: string | null;
}

interface GiftStorage {
  initialize(): Promise<void>;
  list(guildId: string): Promise<GiftEntry[]>;
  /** Signs up or updates the wishlist; false once names are drawn. */
  join(guildId: string, userId: string, wishlist: string): Promise<boolean>;
  leave(guildId: string, userId: string): Promise<"left" | "drawn" | "absent">;
  /** Stores one assignment per entry, all or nothing; null when already drawn or there are too few members. */
  draw(guildId: string, minimum: number, assign: (userIds: string[]) => Map<string, string>): Promise<GiftEntry[] | null>;
  reset(guildId: string): Promise<void>;
}

// Created by the initializer only (no numbered migration), like the other feature tables, so a rollback still starts.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_gift_exchange (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  wishlist TEXT NOT NULL DEFAULT '',
  recipient_id TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);`;

const COLUMNS = `user_id AS "userId", wishlist, recipient_id AS "recipientId"`;
const DRAWN = "SELECT 1 FROM bot_gift_exchange WHERE guild_id = $1 AND recipient_id IS NOT NULL";
const LOCK = "SELECT pg_advisory_xact_lock(hashtext('gift_exchange:' || $1))";

class GiftExchangeRepository implements GiftStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(guildId: string): Promise<GiftEntry[]> {
    const result = await this.pool.query<GiftEntry>(`SELECT ${COLUMNS} FROM bot_gift_exchange WHERE guild_id = $1 ORDER BY joined_at`, [guildId]);
    return result.rows;
  }

  public join(guildId: string, userId: string, wishlist: string): Promise<boolean> {
    return this.locked(guildId, async (query) => {
      if ((await query(DRAWN, [guildId])).length) return false;
      await query(
        `INSERT INTO bot_gift_exchange (guild_id, user_id, wishlist) VALUES ($1, $2, $3)
         ON CONFLICT (guild_id, user_id) DO UPDATE SET wishlist = EXCLUDED.wishlist`,
        [guildId, userId, wishlist],
      );
      return true;
    });
  }

  public leave(guildId: string, userId: string): Promise<"left" | "drawn" | "absent"> {
    return this.locked(guildId, async (query) => {
      if ((await query(DRAWN, [guildId])).length) return "drawn" as const;
      const removed = await query("DELETE FROM bot_gift_exchange WHERE guild_id = $1 AND user_id = $2 RETURNING 1", [guildId, userId]);
      return removed.length ? ("left" as const) : ("absent" as const);
    });
  }

  public draw(guildId: string, minimum: number, assign: (userIds: string[]) => Map<string, string>): Promise<GiftEntry[] | null> {
    return this.locked(guildId, async (query) => {
      if ((await query(DRAWN, [guildId])).length) return null;
      const rows = (await query(`SELECT ${COLUMNS} FROM bot_gift_exchange WHERE guild_id = $1 ORDER BY joined_at`, [guildId])) as GiftEntry[];
      if (rows.length < minimum) return null;
      const pairs = assign(rows.map((row) => row.userId));
      for (const row of rows) {
        row.recipientId = pairs.get(row.userId) ?? null;
        await query("UPDATE bot_gift_exchange SET recipient_id = $3 WHERE guild_id = $1 AND user_id = $2", [guildId, row.userId, row.recipientId]);
      }
      return rows;
    });
  }

  public async reset(guildId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_gift_exchange WHERE guild_id = $1", [guildId]);
  }

  /** One transaction per guild at a time, so nobody joins or leaves in the middle of a draw. */
  private async locked<T>(guildId: string, work: (query: (text: string, values: unknown[]) => Promise<unknown[]>) => Promise<T>): Promise<T> {
    const connection = await this.pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query(LOCK, [guildId]);
      const value = await work(async (text, values) => (await connection.query(text, values)).rows);
      await connection.query("COMMIT");
      return value;
    } catch (error: unknown) {
      await connection.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
  }
}

export { GiftExchangeRepository, type GiftEntry, type GiftStorage };
