import { escapeMarkdown, type Client } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { TwitchStream } from "../../../infrastructure/http/twitch/TwitchClient.js";
import { plainMessage } from "../../../shared/discord/panelMessages.js";

const POLL_INTERVAL_MS = 3 * 60_000;
/** Twitch's name for the game; a listed channel playing anything else is not announced. */
const GAME = "dune: awakening";

interface StreamSource { liveStreams(logins: readonly string[]): Promise<TwitchStream[]> }
interface AnnouncerLog { warn(message: string): void; error(message: string, error?: unknown): void }

const announcement = (stream: TwitchStream): string => {
  const details = [stream.game, stream.title].filter(Boolean).map((part) => escapeMarkdown(part.slice(0, 200))).join(": ");
  return `🔴 **${escapeMarkdown(stream.name)}** is live on Twitch${details ? `\n${details}` : ""}\nhttps://www.twitch.tv/${stream.login}`;
};

/**
 * Posts once when a listed Twitch channel streams Dune: Awakening (#193). Each stream is claimed in PostgreSQL before posting, so a
 * restart never repeats it. Runs on shard 0.
 */
class TwitchAnnouncerService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(
    private readonly client: Client,
    private readonly twitch: StreamSource,
    private readonly storage: DashboardNoticeStorage,
    private readonly config: { channelId: string; logins: readonly string[] },
    private readonly log: AnnouncerLog,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    if (this.client.shard && !this.client.shard.ids.includes(0)) return;
    this.timer = setInterval(() => { void this.run(); }, POLL_INTERVAL_MS);
    this.timer.unref?.();
    void this.run();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass; the number of streams it announced. */
  public async run(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    try {
      // Filtered before claiming, so a stream that switches to the game later is still announced.
      const streams = (await this.twitch.liveStreams(this.config.logins)).filter((stream) => stream.game.toLowerCase() === GAME);
      if (!streams.length) return 0;
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Twitch channel ${this.config.channelId} is not a channel the bot can post in.`);
        return 0;
      }
      let posted = 0;
      for (const stream of streams) {
        if (!(await this.storage.claim(`twitch:${stream.id}`.slice(0, 200)))) continue;
        // Plain text, so Discord shows the stream's preview under it.
        await channel.send(plainMessage({ content: announcement(stream), allowedMentions: { parse: [] } }));
        posted += 1;
      }
      return posted;
    } catch (error: unknown) {
      this.log.error("Unable to check Twitch; will retry.", error);
      return 0;
    } finally {
      this.busy = false;
    }
  }
}

export { TwitchAnnouncerService, announcement };
