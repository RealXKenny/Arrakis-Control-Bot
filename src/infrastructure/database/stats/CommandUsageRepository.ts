import type { Pool } from "pg";

/**
 * Storage for command usage counts (#142): one row per New York day and command path, holding how many times that command
 * started running that day. Counts only: no member, guild, channel or option data is stored.
 *
 * Every shard process adds its own counts with an additive upsert, so several processes and restarts never overwrite
 * each other. Rows older than the keep period are pruned once a day by the primary shard. The table is created by
 * `initialize` only, like the other bot tables.
 */
export interface CommandUsageStorage {
  initialize(): Promise<void>;
  /** Adds `counts` (command path to uses) to the given New York day (`YYYY-MM-DD`). */
  add(day: string, counts: ReadonlyMap<string, number>): Promise<void>;
  /** Removes days older than `keepDays` New York days. Resolves how many rows were removed. */
  prune(keepDays: number): Promise<number>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_command_usage (
  day DATE NOT NULL,
  command TEXT NOT NULL,
  uses BIGINT NOT NULL DEFAULT 0 CHECK (uses >= 0),
  PRIMARY KEY (day, command)
);`;

// One statement for any number of commands: the names and counts are array parameters, never SQL text.
const ADD_SQL = `INSERT INTO bot_command_usage (day, command, uses)
  SELECT $1::date, usage.command, usage.uses FROM unnest($2::text[], $3::bigint[]) AS usage(command, uses)
  ON CONFLICT (day, command) DO UPDATE SET uses = bot_command_usage.uses + EXCLUDED.uses`;

const PRUNE_SQL = "DELETE FROM bot_command_usage WHERE day < (NOW() AT TIME ZONE 'America/New_York')::date - $1::int";

export class CommandUsageRepository implements CommandUsageStorage {
  public constructor(private readonly pool: Pick<Pool, "query">) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async add(day: string, counts: ReadonlyMap<string, number>): Promise<void> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Invalid usage day: ${day}`);
    const commands: string[] = [];
    const uses: number[] = [];
    for (const [command, count] of counts) {
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      commands.push(command);
      uses.push(count);
    }
    if (!commands.length) return;
    await this.pool.query(ADD_SQL, [day, commands, uses]);
  }

  public async prune(keepDays: number): Promise<number> {
    const result = await this.pool.query(PRUNE_SQL, [Math.max(1, Math.floor(keepDays))]);
    return result.rowCount ?? 0;
  }
}
