/** Where the daily market report goes (#124). */
interface MarketReportConfig {
  channelId: string;
}

/**
 * `MARKET_REPORT_CHANNEL_ID`: a channel ID turns the daily report on; empty or `off` leaves it off. It reads the
 * dashboard, so it also needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and `DATABASE_URL` (each day is claimed in
 * `bot_dashboard_notices` before it is posted).
 */
function loadMarketReportConfig(env: NodeJS.ProcessEnv): MarketReportConfig | undefined {
  const channelId = env.MARKET_REPORT_CHANNEL_ID?.trim();
  if (!channelId || channelId.toLowerCase() === "off") return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("MARKET_REPORT_CHANNEL_ID must be a valid Discord channel ID or off.");
  return { channelId };
}

export { loadMarketReportConfig };
export type { MarketReportConfig };
