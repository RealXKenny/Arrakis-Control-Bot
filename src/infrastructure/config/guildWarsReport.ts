/** Where the weekly guild wars report goes (#119). */
interface GuildWarsReportConfig {
  channelId: string;
}

/**
 * `GUILD_WARS_REPORT_CHANNEL_ID`: a channel ID turns the weekly report on; empty or `off` leaves it off. It reads the
 * dashboard, so it also needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and `DATABASE_URL` (each week is claimed in
 * `bot_dashboard_notices` before it is posted).
 */
function loadGuildWarsReportConfig(env: NodeJS.ProcessEnv): GuildWarsReportConfig | undefined {
  const channelId = env.GUILD_WARS_REPORT_CHANNEL_ID?.trim();
  if (!channelId || channelId.toLowerCase() === "off") return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("GUILD_WARS_REPORT_CHANNEL_ID must be a valid Discord channel ID or off.");
  return { channelId };
}

export { loadGuildWarsReportConfig };
export type { GuildWarsReportConfig };
