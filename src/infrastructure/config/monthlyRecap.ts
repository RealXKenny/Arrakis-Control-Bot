/**
 * Monthly leaderboard recap (#59): on the first of each month the bot posts last month's top players and biggest
 * climbers on the Solaris, PvP, playtime and dungeon boards in `MONTHLY_RECAP_CHANNEL_ID` (off while it is empty).
 * See `modules/players/leaderboard/monthlyRecap.ts`.
 */
interface MonthlyRecapConfig {
  channelId: string;
}

const SNOWFLAKE = /^\d{17,20}$/;

/** Reads the setting; null while `MONTHLY_RECAP_CHANNEL_ID` is empty. Throws on a malformed value. */
function loadMonthlyRecapConfig(env: NodeJS.ProcessEnv = process.env): MonthlyRecapConfig | null {
  const channelId = env.MONTHLY_RECAP_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!SNOWFLAKE.test(channelId)) throw new Error("MONTHLY_RECAP_CHANNEL_ID must be a valid Discord channel ID.");
  return Object.freeze({ channelId });
}

export { loadMonthlyRecapConfig, type MonthlyRecapConfig };
