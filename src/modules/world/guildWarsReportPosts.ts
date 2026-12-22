import type { Client, MessageCreateOptions } from "discord.js";

import type { GuildWarsReportConfig } from "../../infrastructure/config/guildWarsReport.js";
import type { DashboardNoticeStorage } from "../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { GuildWarsReport } from "../../infrastructure/http/dashboard/DashboardGuildWarsReportClient.js";
import { withTranslateButton } from "../../shared/discord/translateButton.js";
import { easternDayAndHour } from "../../shared/time/eastern.js";

const POLL_INTERVAL_MS = 15 * 60_000;
/** The report goes out on the first pass on Monday at or after this Eastern hour. */
const POST_HOUR_EASTERN = 9;

interface GuildWarsReportFeed { getReport(): Promise<GuildWarsReport> }
interface GuildWarsReportLog { warn(message: string): void; error(message: string, error?: unknown): void }

const escapeMarkdown = (value: string): string => value.replace(/[*_`~|>\\<#[\]@]/g, "\\$&");

export function buildGuildWarsReportPost(week: NonNullable<GuildWarsReport["week"]>, url: string | null): string {
  const parts = ["## ⚔️ Guild wars: last week"];
  parts.push(...week.winners.map((row) => `${row.place}. **${escapeMarkdown(row.guild)}**: ${row.kills} kills, ${row.deaths} deaths`));
  if (week.rivalries.length) {
    parts.push("**Fiercest rivalries**", ...week.rivalries.map((row) =>
      `- ${escapeMarkdown(row.guilds[0])} ${row.kills[0]} : ${row.kills[1]} ${escapeMarkdown(row.guilds[1])}`));
  }
  if (url) parts.push(`-# This week's standings: ${url}`);
  return parts.join("\n").slice(0, 1_900);
}

/**
 * The weekly guild wars report (#119). The dashboard keeps the scores; this service claims the week in PostgreSQL
 * before posting, so it goes out once even across restarts. Runs on shard 0, only while
 * `GUILD_WARS_REPORT_CHANNEL_ID` is set. A week without a winner posts nothing.
 */
class GuildWarsReportPostService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private postedDay: string | undefined;

  public constructor(
    private readonly client: Client,
    private readonly feed: GuildWarsReportFeed,
    private readonly storage: DashboardNoticeStorage,
    private readonly config: GuildWarsReportConfig,
    private readonly log: GuildWarsReportLog,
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

  /** One pass; true when last week's report was posted by it. */
  public async run(now = new Date()): Promise<boolean> {
    const { day, hour } = easternDayAndHour(now.getTime());
    // `day` is the Eastern calendar date; read as UTC noon it keeps its weekday.
    const monday = new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
    if (this.busy || this.postedDay === day || !monday || hour < POST_HOUR_EASTERN || !this.client.isReady()) return false;
    this.busy = true;
    try {
      const { week, url } = await this.feed.getReport();
      if (!week?.winners.length) return false;
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Guild wars report channel ${this.config.channelId} is not a channel the bot can post in.`);
        return false;
      }
      const claimed = await this.storage.claim(`guild-wars-report:${week.id}`);
      this.postedDay = day;
      if (!claimed) return false;
      await channel.send(withTranslateButton<MessageCreateOptions>({ content: buildGuildWarsReportPost(week, url), allowedMentions: { parse: [] } }));
      return true;
    } catch (error: unknown) {
      this.log.error("Unable to post the weekly guild wars report; will retry.", error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}

export { GuildWarsReportPostService };
