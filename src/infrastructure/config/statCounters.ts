/**
 * Stat counter channels: a category of locked voice channels whose names show live numbers, such as
 * "🎮 Players online: 12/60" or "👥 Members: 1,234". `STAT_COUNTERS` lists the counters in the order they appear;
 * empty turns the feature off.
 */
const STAT_COUNTER_KEYS = ["time", "status", "players", "members", "goal", "online", "messages", "boosts", "storm"] as const;

type StatCounterKey = typeof STAT_COUNTER_KEYS[number];

interface StatCountersConfig {
  /** Counters in channel order, without repeats. */
  counters: StatCounterKey[];
  /** The Discord server the counters live in (`STAT_COUNTERS_GUILD_ID`, default `GUILD_ID`). */
  guildId: string;
  /** An existing category to use (`STAT_COUNTERS_CATEGORY_ID`); null makes the bot create its own. */
  categoryId: string | null;
  /** The name of the category the bot creates (`STAT_COUNTERS_CATEGORY_NAME`). */
  categoryName: string;
  /** Members goal (`STAT_COUNTERS_MEMBER_GOAL`); null picks the next round number on its own. */
  memberGoal: number | null;
  /** IANA time zone for the clock (`STAT_COUNTERS_TIME_ZONE`, default America/New_York). */
  timeZone: string;
  /** Minutes between checks (`STAT_COUNTERS_REFRESH_MINUTES`, 1-60, default 5). */
  refreshMinutes: number;
  /** The server's player slots (`SERVER_MAX_PLAYERS`, shared with the live player list). */
  maxPlayers: number;
}

const DEFAULT_CATEGORY_NAME = "📊 Server stats";
const DEFAULT_REFRESH_MINUTES = 5;
const DEFAULT_MAX_PLAYERS = 60;
const CHANNEL_NAME_LIMIT = 100;

function readSnowflake(env: NodeJS.ProcessEnv, setting: string, fallback?: string): string | null {
  const value = env[setting]?.trim() || fallback?.trim();
  if (!value) return null;
  if (!/^\d{17,20}$/.test(value)) throw new Error(`${setting} must be a valid Discord ID.`);
  return value;
}

function readWholeNumber(env: NodeJS.ProcessEnv, setting: string, fallback: number, min: number, max: number): number {
  const raw = env[setting]?.trim() || String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) throw new Error(`${setting} must be a whole number from ${min} to ${max}.`);
  return value;
}

function readCounters(raw: string): StatCounterKey[] {
  const counters: StatCounterKey[] = [];
  for (const part of raw.split(",")) {
    const key = part.trim().toLowerCase();
    if (!key) continue;
    if (!(STAT_COUNTER_KEYS as readonly string[]).includes(key)) {
      throw new Error(`STAT_COUNTERS has an unknown counter "${key.slice(0, 40)}". Use: ${STAT_COUNTER_KEYS.join(", ")}.`);
    }
    if (!counters.includes(key as StatCounterKey)) counters.push(key as StatCounterKey);
  }
  return counters;
}

function readTimeZone(env: NodeJS.ProcessEnv): string {
  const zone = env.STAT_COUNTERS_TIME_ZONE?.trim() || "America/New_York";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    throw new Error("STAT_COUNTERS_TIME_ZONE must be a time zone name such as UTC or America/New_York.");
  }
}

function readCategoryName(env: NodeJS.ProcessEnv): string {
  const name = env.STAT_COUNTERS_CATEGORY_NAME?.trim() || DEFAULT_CATEGORY_NAME;
  if (Array.from(name).length > CHANNEL_NAME_LIMIT) throw new Error(`STAT_COUNTERS_CATEGORY_NAME must stay within ${CHANNEL_NAME_LIMIT} characters.`);
  return name;
}

/** Null when `STAT_COUNTERS` is empty. Throws on a wrong value. */
function readStatCountersConfig(env: NodeJS.ProcessEnv = process.env): StatCountersConfig | null {
  const counters = readCounters(env.STAT_COUNTERS ?? "");
  if (counters.length === 0) return null;
  const guildId = readSnowflake(env, "STAT_COUNTERS_GUILD_ID", env.GUILD_ID);
  if (!guildId) throw new Error("STAT_COUNTERS needs GUILD_ID (or STAT_COUNTERS_GUILD_ID) to know which Discord server to use.");
  const goal = env.STAT_COUNTERS_MEMBER_GOAL?.trim();
  return {
    counters,
    guildId,
    categoryId: readSnowflake(env, "STAT_COUNTERS_CATEGORY_ID"),
    categoryName: readCategoryName(env),
    memberGoal: goal ? readWholeNumber(env, "STAT_COUNTERS_MEMBER_GOAL", 0, 1, 100_000_000) : null,
    timeZone: readTimeZone(env),
    refreshMinutes: readWholeNumber(env, "STAT_COUNTERS_REFRESH_MINUTES", DEFAULT_REFRESH_MINUTES, 1, 60),
    maxPlayers: readWholeNumber(env, "SERVER_MAX_PLAYERS", DEFAULT_MAX_PLAYERS, 1, 1_000),
  };
}

export { readStatCountersConfig, STAT_COUNTER_KEYS };
export type { StatCounterKey, StatCountersConfig };
