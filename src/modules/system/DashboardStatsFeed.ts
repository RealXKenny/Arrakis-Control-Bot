import type { BotStatsSections } from "../../infrastructure/database/stats/BotStatsRepository.js";
import { StatsUnsupportedError, type BotStats, type DashboardStatsClient } from "../../infrastructure/http/dashboard/DashboardStatsClient.js";

interface StatsFeedOptions {
  intervalMs: number;
  /** Wait after start before the first send, so startup work comes first. */
  firstDelayMs: number;
  version: () => string;
  members: () => Promise<BotStats["members"]>;
  sections: () => Promise<BotStatsSections>;
  warn(message: string): void;
  info(message: string): void;
}

const EMPTY: BotStatsSections = {
  tickets: null,
  suggestions: null,
  giveaways: null,
  honeypot: null,
  applications: null,
  reminders: null,
  levels: null,
  messages: null,
  voiceRooms: null,
  commandUsage: null,
};

/**
 * Every five minutes, sends the dashboard counts for its moderator, admin and owner dashboards: tickets, suggestions,
 * giveaways, honeypot catches, staff applications, reminders, levels, archived messages, voice rooms and 30-day
 * command usage (#142). A failed send
 * is logged once until one works again; nothing retries in between.
 */
export class DashboardStatsFeed {
  private timer?: ReturnType<typeof setInterval>;
  private first?: ReturnType<typeof setTimeout>;
  private failing = false;
  private sending = false;

  public constructor(private readonly client: Pick<DashboardStatsClient, "send">, private readonly options: StatsFeedOptions) {}

  public start(): void {
    if (this.timer || this.first) return;
    this.first = setTimeout(() => {
      this.first = undefined;
      void this.send();
      this.timer = setInterval(() => void this.send(), this.options.intervalMs);
      this.timer.unref();
    }, this.options.firstDelayMs);
    this.first.unref();
  }

  public stop(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = undefined;
    this.timer = undefined;
  }

  public async collect(): Promise<BotStats> {
    const [members, sections] = await Promise.all([
      this.options.members().catch(() => null),
      this.options.sections().catch(() => EMPTY),
    ]);
    return { version: this.options.version(), collectedAt: new Date().toISOString(), members, ...sections };
  }

  public async send(): Promise<BotStats | undefined> {
    if (this.sending) return undefined;
    this.sending = true;
    try {
      const stats = await this.collect();
      await this.client.send(stats);
      if (this.failing) this.options.info("The dashboard receives the bot's numbers again.");
      this.failing = false;
      return stats;
    } catch (error) {
      if (error instanceof StatsUnsupportedError) {
        this.options.warn(`${error.message}; its staff dashboards will not show the bot's numbers.`);
        this.stop();
      } else if (!this.failing) {
        // Dev note: counting sandworms is easy, counting them every five minutes takes commitment.
        this.options.warn(`Sending the bot's numbers to the dashboard failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      this.failing = true;
      return undefined;
    } finally {
      this.sending = false;
    }
  }
}
