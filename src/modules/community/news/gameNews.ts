import type { Client, MessageCreateOptions } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { readBoundedBody } from "../../../infrastructure/http/readBoundedBody.js";

/** Official Dune: Awakening announcements from Steam (b236). One public feed, no key. */
const FEED_URL = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=1172710&count=5&maxlength=300&feeds=steam_community_announcements";
const POLL_INTERVAL_MS = 30 * 60_000;
/** Older posts are never announced, so turning the feed on does not replay the archive. */
const MAX_AGE_MS = 3 * 86_400_000;

interface NewsItem { id: string; title: string; url: string; summary: string; at: number }

function parseNews(value: unknown): NewsItem[] {
  const list = (value as { appnews?: { newsitems?: unknown } } | null)?.appnews?.newsitems;
  if (!Array.isArray(list)) throw new Error("Invalid Steam news response");
  return list.flatMap((entry) => {
    const item = entry as { gid?: unknown; title?: unknown; url?: unknown; contents?: unknown; date?: unknown };
    if (typeof item.gid !== "string" || !/^\d{1,30}$/.test(item.gid) || typeof item.title !== "string" || typeof item.url !== "string" || typeof item.date !== "number") return [];
    if (!/^https:\/\/[^\s<>]+$/.test(item.url)) return [];
    const summary = typeof item.contents === "string" ? item.contents.replace(/\[[^\]]*\]|\{[^}]*\}|https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300) : "";
    return [{ id: item.gid, title: item.title.replace(/[*_`~|]/g, "").slice(0, 200), url: item.url, summary, at: item.date * 1000 }];
  });
}

interface NewsLog { warn(message: string): void; error(message: string, error?: unknown): void }

/** Posts each new announcement once, oldest first. Runs on shard 0 while `GAME_NEWS_CHANNEL_ID` is set. */
class GameNewsService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(
    private readonly client: Client,
    private readonly storage: DashboardNoticeStorage,
    private readonly channelId: string,
    private readonly log: NewsLog,
    private readonly fetcher: typeof fetch = fetch,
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

  /** One pass; returns how many announcements were posted. */
  public async run(now = Date.now()): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    try {
      const response = await this.fetcher(FEED_URL, { signal: AbortSignal.timeout(15_000), redirect: "error" });
      if (!response.ok) throw new Error(`Steam answered HTTP ${response.status}`);
      const body = await readBoundedBody(response, 100_000, "Steam news response too large");
      const fresh = parseNews(JSON.parse(body.toString("utf8"))).filter((item) => now - item.at < MAX_AGE_MS).sort((a, b) => a.at - b.at);
      if (!fresh.length) return 0;
      const channel = await this.client.channels.fetch(this.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Game news channel ${this.channelId} is not a channel the bot can post in.`);
        return 0;
      }
      let posted = 0;
      for (const item of fresh) {
        if (!(await this.storage.claim(`game-news:${item.id}`))) continue;
        await channel.send(withTranslateButton<MessageCreateOptions>({ content: `## 📰 ${item.title}\n${item.summary}\n<${item.url}>`, allowedMentions: { parse: [] } }));
        posted += 1;
      }
      return posted;
    } catch (error: unknown) {
      this.log.error("Unable to read or post the game news; will retry.", error);
      return 0;
    } finally {
      this.busy = false;
    }
  }
}

export { GameNewsService, parseNews };
