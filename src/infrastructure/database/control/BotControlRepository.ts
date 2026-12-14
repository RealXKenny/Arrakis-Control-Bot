import type { Pool } from "pg";

/** The last module switches the bot received from the dashboard. */
interface SavedSwitches {
  revision: number;
  paused: string[];
}

/** The last channel/role overrides the bot received; applied when the bot next starts. */
interface SavedSettings {
  revision: number;
  values: Record<string, string>;
}

interface SwitchStorage {
  initialize(): Promise<void>;
  load(): Promise<SavedSwitches | null>;
  save(switches: SavedSwitches): Promise<void>;
  loadSettings?(): Promise<SavedSettings | null>;
  saveSettings?(settings: SavedSettings): Promise<void>;
}

// One row (id 1): the bot serves one community, and every shard reads the same switches.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_module_switches (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  revision BIGINT NOT NULL,
  paused TEXT[] NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

const CREATE_SETTINGS_TABLE = `CREATE TABLE IF NOT EXISTS bot_setting_overrides (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  revision BIGINT NOT NULL,
  overrides JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

const SETTINGS_SELECT = "SELECT revision, overrides FROM bot_setting_overrides WHERE id = 1";

function settingsRow(row: { revision: string; overrides: unknown } | undefined): SavedSettings | null {
  if (!row) return null;
  const values: Record<string, string> = {};
  if (row.overrides && typeof row.overrides === "object" && !Array.isArray(row.overrides)) {
    for (const [key, value] of Object.entries(row.overrides)) if (typeof value === "string") values[key] = value;
  }
  return { revision: Number(row.revision), values };
}

/**
 * Keeps the dashboard's module switches so a restarted bot runs on the last ones it saw while the dashboard is down.
 * Created by `initialize` only (no numbered migration), like `bot_self_roles`, so a rollback still starts.
 */
class BotControlRepository implements SwitchStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
    await this.pool.query(CREATE_SETTINGS_TABLE);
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

  public async loadSettings(): Promise<SavedSettings | null> {
    return settingsRow((await this.pool.query<{ revision: string; overrides: unknown }>(SETTINGS_SELECT)).rows[0]);
  }

  public async saveSettings(settings: SavedSettings): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_setting_overrides (id, revision, overrides, updated_at) VALUES (1, $1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision, overrides = EXCLUDED.overrides, updated_at = NOW()`,
      [settings.revision, JSON.stringify(settings.values)],
    );
  }
}

/**
 * Reads the saved overrides before the bot has its own pools (at shard start, ahead of the environment check). The
 * table may not exist yet on a first start; that reads as no overrides.
 */
async function readSavedSettings(pool: Pick<Pool, "query">): Promise<SavedSettings | null> {
  const exists = await pool.query<{ found: string | null }>("SELECT to_regclass('bot_setting_overrides') AS found");
  if (!exists.rows[0]?.found) return null;
  return settingsRow((await pool.query<{ revision: string; overrides: unknown }>(SETTINGS_SELECT)).rows[0]);
}

export { BotControlRepository, readSavedSettings };
export type { SavedSettings, SavedSwitches, SwitchStorage };
