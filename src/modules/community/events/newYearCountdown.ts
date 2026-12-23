import type { Client, MessageCreateOptions } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { easternDayAndHour } from "../../../shared/time/eastern.js";

const POLL_INTERVAL_MS = 15 * 60_000;
/** Each day's post goes out on the first pass at or after this Eastern hour; midnight's goes out right away. */
const POST_HOUR_EASTERN = 12;

interface CountdownLog { warn(message: string): void; error(message: string, error?: unknown): void }

/** The post for an Eastern date (`YYYY-MM-DD`): December 26 to 31 count down, January 1 celebrates, other days none. */
function countdownMessage(day: string): string | null {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  if (month === 1 && date === 1) return `## 🎆 Happy New Year!\nWelcome to ${year}. See you on Arrakis.`;
  if (month !== 12 || date < 26) return null;
  const left = 32 - date;
  return `## ⏳ ${left} ${left === 1 ? "day" : "days"} until ${year + 1}\nThe New Year arrives at midnight New York time.`;
}

/**
 * The New Year countdown (#240). Each day is claimed in PostgreSQL before posting, so it goes out once across
 * restarts. Runs on shard 0, only while `NEW_YEAR_CHANNEL_ID` is set.
 */
class NewYearCountdownService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(
    private readonly client: Client,
    private readonly storage: DashboardNoticeStorage,
    private readonly channelId: string,
    private readonly log: CountdownLog,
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

  /** One pass; true when today's post was made by it. */
  public async run(now = new Date()): Promise<boolean> {
    const { day, hour } = easternDayAndHour(now.getTime());
    const content = countdownMessage(day);
    if (this.busy || !content || (!day.endsWith("-01-01") && hour < POST_HOUR_EASTERN) || !this.client.isReady()) return false;
    this.busy = true;
    try {
      const channel = await this.client.channels.fetch(this.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`New Year countdown channel ${this.channelId} is not a channel the bot can post in.`);
        return false;
      }
      if (!(await this.storage.claim(`new-year:${day}`))) return false;
      await channel.send(withTranslateButton<MessageCreateOptions>({ content, allowedMentions: { parse: [] } }));
      return true;
    } catch (error: unknown) {
      this.log.error("Unable to post the New Year countdown; will retry.", error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}

export { NewYearCountdownService, countdownMessage };
