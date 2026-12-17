import type { Pool } from "pg";

interface SlowmodeSchedule {
  id: number;
  guildId: string;
  channelId: string;
  seconds: number;
  /** Bit `d` = the window starts on weekday `d` (0 = Sunday). */
  days: number;
  startMinute: number;
  endMinute: number;
  timeZone: string;
  createdBy: string;
  /** True while the schedule holds the channel's slow mode (its window is open). */
  applied: boolean;
  /** The delay to put back at the end, or null when the schedule changed nothing. */
  previousSeconds: number | null;
}

type NewSlowmodeSchedule = Omit<SlowmodeSchedule, "id" | "applied" | "previousSeconds">;

interface SlowmodeScheduleStorage {
  initialize(): Promise<void>;
  list(guildId: string): Promise<SlowmodeSchedule[]>;
  listForGuilds(guildIds: readonly string[]): Promise<SlowmodeSchedule[]>;
  count(guildId: string): Promise<number>;
  add(schedule: NewSlowmodeSchedule): Promise<SlowmodeSchedule>;
  /** Removes and returns the schedule, or null when this server has no schedule with that id. */
  remove(guildId: string, id: number): Promise<SlowmodeSchedule | null>;
  setApplied(id: number, applied: boolean, previousSeconds: number | null): Promise<void>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_slowmode_schedules (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  seconds INTEGER NOT NULL CHECK (seconds BETWEEN 1 AND 21600),
  days SMALLINT NOT NULL CHECK (days BETWEEN 1 AND 127),
  start_minute SMALLINT NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute SMALLINT NOT NULL CHECK (end_minute BETWEEN 0 AND 1439),
  time_zone TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied BOOLEAN NOT NULL DEFAULT FALSE,
  previous_seconds INTEGER
);
CREATE INDEX IF NOT EXISTS bot_slowmode_schedules_guild_idx ON bot_slowmode_schedules (guild_id, id);`;

interface Row {
  id: string;
  guild_id: string;
  channel_id: string;
  seconds: number;
  days: number;
  start_minute: number;
  end_minute: number;
  time_zone: string;
  created_by: string;
  applied: boolean;
  previous_seconds: number | null;
}

const toSchedule = (row: Row): SlowmodeSchedule => ({
  id: Number(row.id),
  guildId: row.guild_id,
  channelId: row.channel_id,
  seconds: row.seconds,
  days: row.days,
  startMinute: row.start_minute,
  endMinute: row.end_minute,
  timeZone: row.time_zone,
  createdBy: row.created_by,
  applied: row.applied,
  previousSeconds: row.previous_seconds,
});

/**
 * Scheduled slow mode (#107). Whether a schedule currently holds its channel, and what to put back, is saved with the
 * schedule, so a restart in the middle of a window still turns slow mode off at its end. Created by `initialize`
 * only (no numbered migration), like the other moderation tables, so a rollback still starts.
 */
class SlowmodeScheduleRepository implements SlowmodeScheduleStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(guildId: string): Promise<SlowmodeSchedule[]> {
    const result = await this.pool.query<Row>("SELECT * FROM bot_slowmode_schedules WHERE guild_id = $1 ORDER BY id", [guildId]);
    return result.rows.map(toSchedule);
  }

  public async listForGuilds(guildIds: readonly string[]): Promise<SlowmodeSchedule[]> {
    if (guildIds.length === 0) return [];
    const result = await this.pool.query<Row>("SELECT * FROM bot_slowmode_schedules WHERE guild_id = ANY($1::text[]) ORDER BY id", [guildIds]);
    return result.rows.map(toSchedule);
  }

  public async count(guildId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*) AS count FROM bot_slowmode_schedules WHERE guild_id = $1", [guildId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async add(schedule: NewSlowmodeSchedule): Promise<SlowmodeSchedule> {
    const result = await this.pool.query<Row>(
      `INSERT INTO bot_slowmode_schedules (guild_id, channel_id, seconds, days, start_minute, end_minute, time_zone, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [schedule.guildId, schedule.channelId, schedule.seconds, schedule.days, schedule.startMinute, schedule.endMinute, schedule.timeZone, schedule.createdBy],
    );
    return toSchedule(result.rows[0]!);
  }

  public async remove(guildId: string, id: number): Promise<SlowmodeSchedule | null> {
    const result = await this.pool.query<Row>("DELETE FROM bot_slowmode_schedules WHERE guild_id = $1 AND id = $2 RETURNING *", [guildId, id]);
    return result.rows[0] ? toSchedule(result.rows[0]) : null;
  }

  public async setApplied(id: number, applied: boolean, previousSeconds: number | null): Promise<void> {
    await this.pool.query("UPDATE bot_slowmode_schedules SET applied = $2, previous_seconds = $3 WHERE id = $1", [id, applied, previousSeconds]);
  }
}

export { SlowmodeScheduleRepository, type NewSlowmodeSchedule, type SlowmodeSchedule, type SlowmodeScheduleStorage };
