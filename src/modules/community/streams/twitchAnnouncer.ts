import { ButtonBuilder, ButtonStyle, escapeMarkdown, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type Client } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { TwitchStream } from "../../../infrastructure/http/twitch/TwitchClient.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";

const POLL_INTERVAL_MS = 3 * 60_000;
/** Twitch's name for the game; a listed channel playing anything else is not announced. */
const GAME = "dune: awakening";
/** New posts per pass, so a restart into a busy category does not flood the channel; the rest follow. */
const POSTS_PER_PASS = 5;

interface StreamSource {
  liveStreams(logins: readonly string[]): Promise<TwitchStream[]>;
  gameStreams(game: string): Promise<TwitchStream[]>;
}
interface AnnouncerLog { warn(message: string): void; error(message: string, error?: unknown): void }

/** The stream as a panel: who, what, a preview frame and a button to watch. */
const announcement = (stream: TwitchStream) => {
  const url = `https://www.twitch.tv/${stream.login}`;
  const watching = stream.viewers === 1 ? "1 viewer" : `${stream.viewers} viewers`;
  const panel = createContainer({
    title: `## 🔴 ${escapeMarkdown(stream.name)} is live`,
    body: [escapeMarkdown(stream.title.slice(0, 200)), `-# ${escapeMarkdown(stream.game)} · ${watching}`].filter(Boolean).join("\n"),
  });
  if (/^https:\/\//.test(stream.thumbnail)) {
    panel.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(stream.thumbnail).setDescription(`Preview of ${stream.name}'s stream`.slice(0, 1_000))));
  }
  panel.addActionRowComponents((row) => row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Watch on Twitch").setURL(url)));
  return { components: [panel], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] as never[] } };
};

/**
 * Posts once when a Twitch channel streams Dune: Awakening (#193): the listed ones, or the whole category. Each stream is claimed in PostgreSQL before posting, so a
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
      const live = this.config.logins.length ? await this.twitch.liveStreams(this.config.logins) : await this.twitch.gameStreams("Dune: Awakening");
      const streams = live.filter((stream) => stream.game.toLowerCase() === GAME);
      if (!streams.length) return 0;
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Twitch channel ${this.config.channelId} is not a channel the bot can post in.`);
        return 0;
      }
      let posted = 0;
      for (const stream of streams) {
        if (posted >= POSTS_PER_PASS) break;
        if (!(await this.storage.claim(`twitch:${stream.id}`.slice(0, 200)))) continue;
        await channel.send(announcement(stream));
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
