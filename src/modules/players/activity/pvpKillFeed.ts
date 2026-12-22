import type { Client } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";

const POLL_INTERVAL_MS = 60_000;
/** Older kills are never posted, so turning the feed on or a long outage cannot flood the channel. */
const MAX_AGE_MS = 10 * 60_000;

interface Kill { time: number; killer: string; victim: string }
interface KillFeedApi { call(method: "GET", path: string, options: { query: Record<string, string | number> }): Promise<unknown> }
interface KillFeedLog { warn(message: string): void; error(message: string, error?: unknown): void }

const clean = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 64).replace(/[*_`~|>\\<#[\]@]/g, "\\$&") : null;

/** The fresh kills from a `players/combat` reply, oldest first. */
function freshKills(response: unknown, now: number): Kill[] {
  const rows = (response as { recentKills?: unknown } | null)?.recentKills;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: { time?: unknown; killer?: unknown; victim?: unknown } | null) => {
    const time = typeof row?.time === "string" ? Date.parse(row.time) : NaN;
    const killer = clean(row?.killer);
    const victim = clean(row?.victim);
    return killer && victim && now - time <= MAX_AGE_MS ? [{ time, killer, victim }] : [];
  }).sort((a, b) => a.time - b.time);
}

const killLine = (kill: Kill): string => `⚔️ **${kill.killer}** defeated **${kill.victim}** <t:${Math.floor(kill.time / 1000)}:R>`;

/**
 * The PvP kill feed (#176), from the Console's recorded combat. Each kill is claimed in PostgreSQL before posting, so
 * it appears once across restarts. Runs on shard 0, only while `PVP_FEED_CHANNEL_ID` is set.
 */
class PvpKillFeedService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(
    private readonly client: Client,
    private readonly api: KillFeedApi,
    private readonly storage: DashboardNoticeStorage,
    private readonly channelId: string,
    private readonly log: KillFeedLog,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    if (this.client.shard && !this.client.shard.ids.includes(0)) return;
    this.timer = setInterval(() => { void this.run(); }, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass; the number of kills it posted. */
  public async run(now = Date.now()): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    try {
      const kills = freshKills(await this.api.call("GET", "/api/players/combat", { query: { leaderboardLimit: 10, killsLimit: 50 } }), now);
      if (!kills.length) return 0;
      const channel = await this.client.channels.fetch(this.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`PvP feed channel ${this.channelId} is not a channel the bot can post in.`);
        return 0;
      }
      const lines: string[] = [];
      for (const kill of kills) {
        if (await this.storage.claim(`pvp-kill:${kill.time}:${kill.killer}:${kill.victim}`.slice(0, 200))) lines.push(killLine(kill));
      }
      // Ten lines a message keeps a busy fight readable and well inside Discord's limit.
      for (let start = 0; start < lines.length; start += 10) {
        await channel.send({ content: lines.slice(start, start + 10).join("\n"), allowedMentions: { parse: [] } });
      }
      return lines.length;
    } catch (error: unknown) {
      this.log.error("Unable to update the PvP kill feed; will retry.", error);
      return 0;
    } finally {
      this.busy = false;
    }
  }
}

export { PvpKillFeedService, freshKills, killLine };
