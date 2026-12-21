import type { Pool } from "pg";

/** Which tip was posted on which day, per server (#110). */
interface DailyTipStorage {
  initialize(): Promise<void>;
  /**
   * Claims a server's post for one local day with the chosen tip. Resolves false when that day is already claimed, so
   * only one shard or process posts, and a restart later the same day does not post again.
   */
  claim(guildId: string, day: string, tipId: string, postedAt: Date): Promise<boolean>;
  /** Gives a day back after its post failed, so a later tick can try again. */
  release(guildId: string, day: string): Promise<void>;
  /** When each tip was last posted in the server since `since`. */
  recent(guildId: string, since: Date): Promise<Map<string, Date>>;
  /** Forgets posts older than `before`. */
  prune(before: Date): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_daily_tips (
  guild_id TEXT NOT NULL,
  day TEXT NOT NULL,
  tip_id TEXT NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (guild_id, day)
);`;

/**
 * Daily game tip history (#110). One row per server and local day: the day is the primary key, so claiming it is
 * atomic. Created by `initialize` only (no numbered migration), like the other bot tables; dropping it only lets tips
 * repeat sooner.
 */
class DailyTipRepository implements DailyTipStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async claim(guildId: string, day: string, tipId: string, postedAt: Date): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO bot_daily_tips (guild_id, day, tip_id, posted_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (guild_id, day) DO NOTHING RETURNING day`,
      [guildId, day, tipId, postedAt],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async release(guildId: string, day: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_daily_tips WHERE guild_id = $1 AND day = $2", [guildId, day]);
  }

  public async recent(guildId: string, since: Date): Promise<Map<string, Date>> {
    const result = await this.pool.query<{ tip_id: string; last: Date }>(
      "SELECT tip_id, MAX(posted_at) AS last FROM bot_daily_tips WHERE guild_id = $1 AND posted_at >= $2 GROUP BY tip_id",
      [guildId, since],
    );
    return new Map(result.rows.map((row) => [row.tip_id, row.last]));
  }

  public async prune(before: Date): Promise<void> {
    await this.pool.query("DELETE FROM bot_daily_tips WHERE posted_at < $1", [before]);
  }
}

export { DailyTipRepository, type DailyTipStorage };
