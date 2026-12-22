import { easternDayAndHour } from "../../shared/time/eastern.js";
import type { Client, MessageCreateOptions } from "discord.js";

import type { MarketReportConfig } from "../../infrastructure/config/marketReport.js";
import type { DashboardNoticeStorage } from "../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { MarketMove, MarketReport } from "../../infrastructure/http/dashboard/DashboardMarketReportClient.js";
import { withTranslateButton } from "../../shared/discord/translateButton.js";
import { formatSolaris } from "../players/bank/bankCard.js";

const POLL_INTERVAL_MS = 15 * 60_000;
/** The report goes out on the first pass at or after this UTC hour. */
const POST_HOUR_EASTERN = 8;

interface MarketReportFeed { getReport(): Promise<MarketReport> }
interface MarketReportLog { warn(message: string): void; error(message: string, error?: unknown): void }

const escapeMarkdown = (value: string): string => value.replace(/[*_`~|>\\<#[\]@]/g, "\\$&");

const line = (move: MarketMove): string =>
  `- **${escapeMarkdown(move.name)}**${move.grade ? ` (grade ${move.grade})` : ""}: ${formatSolaris(move.from)} → ${formatSolaris(move.to)} (${move.changePercent > 0 ? "+" : ""}${move.changePercent}%)`;

export function buildMarketReportPost(report: MarketReport): string {
  const parts = ["## 📈 Daily market report", "-# Lowest asking prices, last 24 hours, among the most listed items."];
  if (report.up.length) parts.push("**Rising**", ...report.up.map(line));
  if (report.down.length) parts.push("**Falling**", ...report.down.map(line));
  if (report.url) parts.push(`-# See the whole market: ${report.url}`);
  return parts.join("\n").slice(0, 1_900);
}

/**
 * The daily market report (#124). The dashboard works out the moves; this service claims the day in PostgreSQL before
 * posting, so it goes out once even across restarts. Runs on shard 0, only while `MARKET_REPORT_CHANNEL_ID` is set.
 * A day with nothing to report is left unclaimed and tried again.
 */
class MarketReportPostService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private postedDay: string | undefined;

  public constructor(
    private readonly client: Client,
    private readonly feed: MarketReportFeed,
    private readonly storage: DashboardNoticeStorage,
    private readonly config: MarketReportConfig,
    private readonly log: MarketReportLog,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    if (this.client.shard && !this.client.shard.ids.includes(0)) return;
    const tick = (): void => { void this.run(); };
    tick();
    this.timer = setInterval(tick, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass; true when today's report was posted by it. */
  public async run(now = new Date()): Promise<boolean> {
    const { day, hour } = easternDayAndHour(now.getTime());
    if (this.busy || this.postedDay === day || hour < POST_HOUR_EASTERN || !this.client.isReady()) return false;
    this.busy = true;
    try {
      const report = await this.feed.getReport();
      if (!report.up.length && !report.down.length) return false;
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Market report channel ${this.config.channelId} is not a channel the bot can post in.`);
        return false;
      }
      const claimed = await this.storage.claim(`market-report:${day}`);
      this.postedDay = day;
      if (!claimed) return false;
      await channel.send(withTranslateButton<MessageCreateOptions>({ content: buildMarketReportPost(report), allowedMentions: { parse: [] } }));
      return true;
    } catch (error: unknown) {
      this.log.error("Unable to post the daily market report; will retry.", error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}

export { MarketReportPostService };
