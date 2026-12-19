import type { Pool } from "pg";

/**
 * Month-start leaderboard snapshots for the monthly recap (#59).
 *
 * The game only reports all-time totals (Solari held, PvP kills, seconds played, each dungeon's fastest run), so a
 * month's change is the difference between two snapshots: the one taken at the start of the month and the one taken
 * at the start of the next. The bot takes one snapshot per month, on its first check of that month, and keeps it here
 * so a restart neither loses it nor takes a second one. `posted_at` on a month's row records that its recap was sent.
 */

/** One character on the Solaris board, keyed by character id. */
interface SolarisBaseline {
  name: string;
  /** Total Solari, decimal string (can exceed Number.MAX_SAFE_INTEGER). */
  balance: string;
}

/** One character on the playtime board, keyed by character id. */
interface PlaytimeBaseline {
  name: string;
  seconds: number;
}

/** One character on the PvP board, keyed by character name (the Console's combat board sends no ids). */
interface PvpBaseline {
  kills: number;
  deaths: number;
}

/** One dungeon and difficulty's record, keyed by `dungeonId:difficulty`. */
interface DungeonBaseline {
  durationMs: number;
  runCount: number;
  party: string[];
}

/**
 * Every board as it stood when the snapshot was taken. A board is absent when the Console does not offer it (PvP or
 * dungeons on an older Console) or could not be read when the snapshot was taken.
 */
interface MonthlyBoards {
  solaris?: Record<string, SolarisBaseline>;
  playtime?: Record<string, PlaytimeBaseline>;
  pvp?: Record<string, PvpBaseline>;
  dungeons?: Record<string, DungeonBaseline>;
}

interface MonthlyBaseline {
  /** `YYYY-MM` in UTC. */
  month: string;
  boards: MonthlyBoards;
  takenAt: Date;
  /** When this month's recap was posted; null until then. */
  postedAt: Date | null;
}

interface MonthlyLeaderboardStorage {
  initialize(): Promise<void>;
  get(month: string): Promise<MonthlyBaseline | null>;
  /** Saves a month's snapshot; false when that month already has one (the first one taken is kept). */
  save(month: string, boards: MonthlyBoards, takenAt: Date): Promise<boolean>;
  markPosted(month: string, postedAt: Date): Promise<void>;
  /** Deletes snapshots of months before `month` (`YYYY-MM`); returns how many were removed. */
  pruneBefore(month: string): Promise<number>;
}

// Created by the initializer (no numbered migration), like the other feature tables.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_monthly_leaderboards (
  month TEXT PRIMARY KEY,
  boards JSONB NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL,
  posted_at TIMESTAMPTZ
);`;

interface Row {
  month: string;
  boards: MonthlyBoards;
  taken_at: Date;
  posted_at: Date | null;
}

class MonthlyLeaderboardRepository implements MonthlyLeaderboardStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async get(month: string): Promise<MonthlyBaseline | null> {
    const result = await this.pool.query<Row>("SELECT month, boards, taken_at, posted_at FROM bot_monthly_leaderboards WHERE month = $1", [month]);
    const row = result.rows[0];
    return row ? { month: row.month, boards: row.boards, takenAt: row.taken_at, postedAt: row.posted_at } : null;
  }

  public async save(month: string, boards: MonthlyBoards, takenAt: Date): Promise<boolean> {
    // ON CONFLICT DO NOTHING: two overlapping saves (a slow tick and a restart) keep the first snapshot.
    const result = await this.pool.query("INSERT INTO bot_monthly_leaderboards (month, boards, taken_at) VALUES ($1, $2::jsonb, $3) ON CONFLICT DO NOTHING RETURNING month", [month, JSON.stringify(boards), takenAt]);
    return result.rows.length === 1;
  }

  public async markPosted(month: string, postedAt: Date): Promise<void> {
    await this.pool.query("UPDATE bot_monthly_leaderboards SET posted_at = $2 WHERE month = $1", [month, postedAt]);
  }

  public async pruneBefore(month: string): Promise<number> {
    // `YYYY-MM` strings sort the same way as the months they name.
    const result = await this.pool.query("DELETE FROM bot_monthly_leaderboards WHERE month < $1", [month]);
    return result.rowCount ?? 0;
  }
}

export { MonthlyLeaderboardRepository, type DungeonBaseline, type MonthlyBaseline, type MonthlyBoards, type MonthlyLeaderboardStorage, type PlaytimeBaseline, type PvpBaseline, type SolarisBaseline };
