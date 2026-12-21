/**
 * Crash reports for staff (#143): a short, member-data-free report of each unexpected command, button, menu, form,
 * autocomplete or listener error goes to `CRASH_REPORT_CHANNEL_ID` (off while it is empty). See
 * `modules/system/crash-reports/crashReports.ts`.
 */
interface CrashReportConfig {
  channelId: string;
}

const SNOWFLAKE = /^\d{17,20}$/;

/** Reads the setting; null while `CRASH_REPORT_CHANNEL_ID` is empty. Throws on a malformed value. */
function loadCrashReportConfig(env: NodeJS.ProcessEnv = process.env): CrashReportConfig | null {
  const channelId = env.CRASH_REPORT_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!SNOWFLAKE.test(channelId)) throw new Error("CRASH_REPORT_CHANNEL_ID must be a valid Discord channel ID.");
  return Object.freeze({ channelId });
}

export { loadCrashReportConfig, type CrashReportConfig };
