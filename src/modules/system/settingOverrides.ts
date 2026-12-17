import pg from "pg";

import { readSavedSettings, type SavedSettings } from "../../infrastructure/database/control/BotControlRepository.js";
import { botSetting, normalizeSettingValue } from "./botSettingsCatalog.js";


let appliedRevision = 0;

/** Settings revision this process started with (0 when none were saved or they could not be read). */
export function appliedSettingsRevision(): number {
  return appliedRevision;
}

/**
 * Lays saved portal overrides over the environment. Only keys in the settings catalog with a Discord id (or, for a
 * list setting, a list of channel ids) are used, so a damaged or hostile row can never change the token, URLs or
 * staff roles. Returns the keys it changed.
 */
export function overlaySettings(env: NodeJS.ProcessEnv, saved: SavedSettings | null): string[] {
  if (!saved) return [];
  const changed: string[] = [];
  for (const [key, raw] of Object.entries(saved.values)) {
    const setting = botSetting(key);
    const value = setting ? normalizeSettingValue(setting.kind, raw) : null;
    if (!value) continue;
    if (env[key] !== value) changed.push(key);
    env[key] = value;
  }
  appliedRevision = saved.revision;
  return changed;
}

/**
 * Runs once per shard process before the environment is checked: reads the overrides the bot saved from the portal
 * and applies them. Any trouble (no DATABASE_URL, database down, first start) leaves the environment as it is.
 */
export async function applySavedSettingOverrides(env: NodeJS.ProcessEnv = process.env): Promise<{ changed: string[]; error?: string }> {
  const connectionString = env.DATABASE_URL;
  if (!connectionString) return { changed: [] };
  const ssl = env.DATABASE_SSL === "true" ? { rejectUnauthorized: env.DATABASE_SSL_VERIFY !== "false" } : undefined;
  const pool = new pg.Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    application_name: "arrakis-control-settings",
    ...(ssl ? { ssl } : {}),
  });
  pool.on("error", () => undefined);
  try {
    return { changed: overlaySettings(env, await readSavedSettings(pool)) };
  } catch (error) {
    // Dev note: if the well is dry at dawn, march on the map you were issued.
    return { changed: [], error: error instanceof Error ? error.message : String(error) };
  } finally {
    await pool.end().catch(() => undefined);
  }
}
