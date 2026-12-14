import type { Pool } from "pg";

/** The last module switches the bot received from the dashboard. */
interface SavedSwitches {
  revision: number;
  paused: string[];
}

interface SwitchStorage {
  initialize(): Promise<void>;
  load(): Promise<SavedSwitches | null>;
  save(switches: SavedSwitches): Promise<void>;
}

// One row (id 1): the bot serves one community, and every shard reads the same switches.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_module_switches (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  revision BIGINT NOT NULL,
  paused TEXT[] NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

/**
 * Keeps the dashboard's module switches so a restarted bot runs on the last ones it saw while the dashboard is down.
 * Created by `initialize` only (no numbered migration), like `bot_self_roles`, so a rollback still starts.
 */
class BotControlRepository implements SwitchStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async load(): Promise<SavedSwitches | null> {
    const result = await this.pool.query<{ revision: string; paused: string[] }>("SELECT revision, paused FROM bot_module_switches WHERE id = 1");
    const row = result.rows[0];
    return row ? { revision: Number(row.revision), paused: row.paused } : null;
  }

  public async save(switches: SavedSwitches): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_module_switches (id, revision, paused, updated_at) VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision, paused = EXCLUDED.paused, updated_at = NOW()`,
      [switches.revision, switches.paused],
    );
  }
}

export { BotControlRepository };
export type { SavedSwitches, SwitchStorage };
