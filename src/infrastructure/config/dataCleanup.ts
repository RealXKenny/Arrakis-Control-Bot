/**
 * Automatic cleanup of old data (#144). Once a day, in the `DATA_CLEANUP_HOUR` (New York time), the primary shard removes
 * finished records the bot no longer needs, each after its own keep period. 0 keeps that kind forever. See
 * `modules/system/data-cleanup/dataCleanup.ts`.
 *
 * Kinds and defaults:
 * - `DATA_CLEANUP_GIVEAWAYS_DAYS` (90): ended giveaways, with their entries and rerolls.
 * - `DATA_CLEANUP_POLLS_DAYS` (90): closed polls, with their votes.
 * - `DATA_CLEANUP_LFG_DAYS` (30): closed `/lfg` posts.
 * - `DATA_CLEANUP_BROADCASTS_DAYS` (365): the staff game chat broadcast log.
 *
 * Archived messages keep their own setting, `MESSAGE_ARCHIVE_RETENTION_DAYS`, and their own hourly trim.
 */
interface DataCleanupConfig {
  /** New York hour (0 to 23) the cleanup starts in. */
  hour: number;
  giveawaysDays: number;
  pollsDays: number;
  lfgDays: number;
  broadcastsDays: number;
}

/** The longest keep period: about ten years, the same ceiling as `MESSAGE_ARCHIVE_RETENTION_DAYS`. */
const MAX_DAYS = 3650;

function readDays(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const days = Number(raw);
  if (!/^\d+$/.test(raw) || days > MAX_DAYS) throw new Error(`${key} must be a whole number of days from 0 (keep forever) to ${MAX_DAYS}.`);
  return days;
}

/**
 * Reads the settings; null when `DATA_CLEANUP_HOUR` is `off`. Throws on a malformed value so a typo stops the start
 * instead of silently deleting on the wrong schedule.
 */
function loadDataCleanupConfig(env: NodeJS.ProcessEnv = process.env): DataCleanupConfig | null {
  const rawHour = env.DATA_CLEANUP_HOUR?.trim().toLowerCase() ?? "";
  if (rawHour === "off") return null;
  const hour = rawHour ? Number(rawHour) : 4;
  if (rawHour && (!/^\d{1,2}$/.test(rawHour) || hour > 23)) throw new Error("DATA_CLEANUP_HOUR must be an hour from 0 to 23 (New York time), or off.");
  return Object.freeze({
    hour,
    giveawaysDays: readDays(env, "DATA_CLEANUP_GIVEAWAYS_DAYS", 90),
    pollsDays: readDays(env, "DATA_CLEANUP_POLLS_DAYS", 90),
    lfgDays: readDays(env, "DATA_CLEANUP_LFG_DAYS", 30),
    broadcastsDays: readDays(env, "DATA_CLEANUP_BROADCASTS_DAYS", 365),
  });
}

export { loadDataCleanupConfig, type DataCleanupConfig };
