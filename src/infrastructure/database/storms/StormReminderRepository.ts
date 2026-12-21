import type { Pool } from "pg";

/** One member's personal storm reminders (#58): the lead times, in minutes before the storm arrives, largest first. */
interface StormReminder {
  userId: string;
  leads: number[];
}

interface StormReminderStorage {
  initialize(): Promise<void>;
  /** The member's lead times, largest first, or an empty list when they have none. */
  get(guildId: string, userId: string): Promise<number[]>;
  /** Saves the member's lead times (already validated), replacing any earlier choice. An empty list removes them. */
  set(guildId: string, userId: string, leads: readonly number[]): Promise<void>;
  /** Everyone in the guild with reminders, for the once-a-minute check. */
  list(guildId: string): Promise<StormReminder[]>;
  /**
   * Claims reminders for one storm: inserts one row per (member, storm, lead) and returns the leads that were not
   * claimed before. The claim is made before the DM is sent, so a restart, a retry or a second process never sends
   * the same reminder twice; a DM that then fails is not retried.
   */
  claim(guildId: string, userId: string, stormStart: number, leads: readonly number[]): Promise<number[]>;
  /** Forgets claims for storms that started before `before` (ms), so the table stays small. */
  pruneClaims(before: number): Promise<void>;
}

// Created by the initializer (no numbered migration), like the other feature tables, so a rollback still starts.
// The CHECK mirrors the picker's limits: one or two lead times from 5 minutes to 24 hours.
const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS bot_storm_reminders (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    leads INTEGER[] NOT NULL CHECK (cardinality(leads) BETWEEN 1 AND 2 AND 5 <= ALL (leads) AND 1440 >= ALL (leads)),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id, user_id)
  );`,
  `CREATE TABLE IF NOT EXISTS bot_storm_reminder_claims (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    storm_start BIGINT NOT NULL,
    lead_minutes INTEGER NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id, user_id, storm_start, lead_minutes)
  );`,
  "CREATE INDEX IF NOT EXISTS bot_storm_reminder_claims_start ON bot_storm_reminder_claims (storm_start);",
];

class StormReminderRepository implements StormReminderStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    for (const statement of CREATE_TABLES) await this.pool.query(statement);
  }

  public async get(guildId: string, userId: string): Promise<number[]> {
    const result = await this.pool.query<{ leads: number[] }>("SELECT leads FROM bot_storm_reminders WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
    return [...(result.rows[0]?.leads ?? [])].map(Number).sort((a, b) => b - a);
  }

  public async set(guildId: string, userId: string, leads: readonly number[]): Promise<void> {
    if (!leads.length) {
      await this.pool.query("DELETE FROM bot_storm_reminders WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
      return;
    }
    await this.pool.query(
      `INSERT INTO bot_storm_reminders (guild_id, user_id, leads) VALUES ($1, $2, $3::integer[])
       ON CONFLICT (guild_id, user_id) DO UPDATE SET leads = EXCLUDED.leads, updated_at = NOW()`,
      [guildId, userId, [...leads]],
    );
  }

  public async list(guildId: string): Promise<StormReminder[]> {
    const result = await this.pool.query<{ user_id: string; leads: number[] }>("SELECT user_id, leads FROM bot_storm_reminders WHERE guild_id = $1 ORDER BY user_id", [guildId]);
    return result.rows.map((row) => ({ userId: row.user_id, leads: [...row.leads].map(Number).sort((a, b) => b - a) }));
  }

  public async claim(guildId: string, userId: string, stormStart: number, leads: readonly number[]): Promise<number[]> {
    if (!leads.length) return [];
    const result = await this.pool.query<{ lead_minutes: number }>(
      `INSERT INTO bot_storm_reminder_claims (guild_id, user_id, storm_start, lead_minutes)
       SELECT $1, $2, $3, lead FROM unnest($4::integer[]) AS lead
       ON CONFLICT DO NOTHING RETURNING lead_minutes`,
      [guildId, userId, stormStart, [...leads]],
    );
    return result.rows.map((row) => Number(row.lead_minutes)).sort((a, b) => b - a);
  }

  public async pruneClaims(before: number): Promise<void> {
    await this.pool.query("DELETE FROM bot_storm_reminder_claims WHERE storm_start < $1", [before]);
  }
}

export { StormReminderRepository, type StormReminder, type StormReminderStorage };
