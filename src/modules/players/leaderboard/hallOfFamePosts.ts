import type { Client, MessageCreateOptions } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { HallOfFame } from "../../../infrastructure/http/dashboard/DashboardHallOfFameClient.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { formatHallOfFame } from "./hallOfFame.js";

const POLL_INTERVAL_MS = 60 * 60_000;

interface HallFeed { getHallOfFame(): Promise<HallOfFame> }
interface HallPostLog { warn(message: string): void; error(message: string, error?: unknown): void }

/**
 * Posts the hall of fame when a weekly race closes (#181). Each closed week is claimed in PostgreSQL before posting,
 * so it goes out once even across restarts. Runs on shard 0, only while `HALL_OF_FAME_CHANNEL_ID` is set.
 */
class HallOfFamePostService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(
    private readonly client: Client,
    private readonly feed: HallFeed,
    private readonly storage: DashboardNoticeStorage,
    private readonly channelId: string,
    private readonly log: HallPostLog,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer || (this.client.shard && !this.client.shard.ids.includes(0))) return;
    const tick = (): void => { void this.run(); };
    tick();
    this.timer = setInterval(tick, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass; true when a new week was posted by it. */
  public async run(): Promise<boolean> {
    if (this.busy || !this.client.isReady()) return false;
    this.busy = true;
    try {
      const hall = await this.feed.getHallOfFame();
      const week = hall.weeks[0]?.weekId;
      if (!week) return false;
      const channel = await this.client.channels.fetch(this.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Hall of fame channel ${this.channelId} is not a channel the bot can post in.`);
        return false;
      }
      if (!(await this.storage.claim(`hall-of-fame:${week}`))) return false;
      await channel.send(withTranslateButton<MessageCreateOptions>({ content: truncateDiscordText(`## 🏛️ Hall of Fame\n${formatHallOfFame(hall)}`, 1_900), allowedMentions: { parse: [] } }));
      return true;
    } catch (error: unknown) {
      this.log.error("Unable to post the hall of fame; will retry.", error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}

export { HallOfFamePostService };
