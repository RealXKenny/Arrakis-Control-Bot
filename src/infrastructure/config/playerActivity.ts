/**
 * Live player list settings. `PLAYER_LIST_CHANNEL_ID` gets one post listing who is online and offline;
 * `PLAYER_COUNT_CHANNEL_ID` (usually a locked voice channel) is renamed to the online count, such as
 * "🟢 Players online: 12/60". Either can be used alone; with neither set the feature is off.
 */
interface PlayerActivityConfig {
  listChannelId: string | null;
  countChannelId: string | null;
  /** Minutes between checks (`PLAYER_LIST_REFRESH_MINUTES`, 1-60, default 2). */
  refreshMinutes: number;
  /** The server's player slots (`SERVER_MAX_PLAYERS`, 1-1000, default 60). */
  maxPlayers: number;
  /** Custom channel name with `{online}` and optionally `{max}` (`PLAYER_COUNT_CHANNEL_NAME`); null uses the default. */
  countChannelName: string | null;
  /**
   * Characters left out of the list and the counts (`PLAYER_LIST_HIDDEN_PLAYERS`, comma-separated character names
   * or ids), lowercased, such as a bot or test account. The bot's own Discord name is always hidden as well.
   */
  hiddenPlayers: string[];
}

const DEFAULT_REFRESH_MINUTES = 2;
const DEFAULT_MAX_PLAYERS = 60;
const CHANNEL_NAME_LIMIT = 100;
const MAX_HIDDEN_PLAYERS = 100;

function readChannelId(env: NodeJS.ProcessEnv, setting: string): string | null {
  const value = env[setting]?.trim();
  if (!value) return null;
  if (!/^\d{17,20}$/.test(value)) throw new Error(`${setting} must be a valid Discord channel ID.`);
  return value;
}

function readWholeNumber(env: NodeJS.ProcessEnv, setting: string, fallback: number, min: number, max: number): number {
  const raw = env[setting]?.trim() || String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) throw new Error(`${setting} must be a whole number from ${min} to ${max}.`);
  return value;
}

function readChannelName(env: NodeJS.ProcessEnv, maxPlayers: number): string | null {
  const template = env.PLAYER_COUNT_CHANNEL_NAME?.trim();
  if (!template) return null;
  if (!template.includes("{online}")) throw new Error("PLAYER_COUNT_CHANNEL_NAME must contain {online}.");
  const longest = template.replaceAll("{online}", String(maxPlayers)).replaceAll("{max}", String(maxPlayers));
  if (Array.from(longest).length > CHANNEL_NAME_LIMIT) throw new Error(`PLAYER_COUNT_CHANNEL_NAME must stay within ${CHANNEL_NAME_LIMIT} characters.`);
  return template;
}

function readHiddenPlayers(env: NodeJS.ProcessEnv): string[] {
  const entries = [...new Set((env.PLAYER_LIST_HIDDEN_PLAYERS ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean))];
  if (entries.length > MAX_HIDDEN_PLAYERS) throw new Error(`PLAYER_LIST_HIDDEN_PLAYERS can list at most ${MAX_HIDDEN_PLAYERS} characters.`);
  return entries;
}

/** The server's player slots (`SERVER_MAX_PLAYERS`, 1-1000, default 60), also for features without a player list (#137). */
function readServerMaxPlayers(env: NodeJS.ProcessEnv = process.env): number {
  return readWholeNumber(env, "SERVER_MAX_PLAYERS", DEFAULT_MAX_PLAYERS, 1, 1_000);
}

/** Null when neither channel is set. Throws on a wrong value. */
function readPlayerActivityConfig(env: NodeJS.ProcessEnv = process.env): PlayerActivityConfig | null {
  const listChannelId = readChannelId(env, "PLAYER_LIST_CHANNEL_ID");
  const countChannelId = readChannelId(env, "PLAYER_COUNT_CHANNEL_ID");
  if (!listChannelId && !countChannelId) return null;
  const refreshMinutes = readWholeNumber(env, "PLAYER_LIST_REFRESH_MINUTES", DEFAULT_REFRESH_MINUTES, 1, 60);
  const maxPlayers = readServerMaxPlayers(env);
  return { listChannelId, countChannelId, refreshMinutes, maxPlayers, countChannelName: readChannelName(env, maxPlayers), hiddenPlayers: readHiddenPlayers(env) };
}

export { readPlayerActivityConfig, readServerMaxPlayers };
export type { PlayerActivityConfig };
