import { AuditLogEvent, type Client, type Guild } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import { easternDayAndHour } from "../../../shared/time/eastern.js";

const POLL_INTERVAL_MS = 15 * 60_000;
/** The summary goes out on the first pass on Monday at or after this Eastern hour. */
const POST_HOUR_EASTERN = 9;
const WEEK_MS = 7 * 24 * 60 * 60_000;
/** Audit log pages of 100 read for each action; a week busier than this is reported as "at least". */
const MAX_PAGES = 10;
const ACTIONS = [
  [AuditLogEvent.AutoModerationBlockMessage, "blocked"],
  [AuditLogEvent.AutoModerationFlagToChannel, "flagged"],
  [AuditLogEvent.AutoModerationUserCommunicationDisabled, "timed out"],
] as const;

interface AutoModHit { action: (typeof ACTIONS)[number][1]; rule: string; userId: string | null; channelId: string | null }
interface AutoModSummaryLog { warn(message: string): void; error(message: string, error?: unknown): void }

/** The most common values first, at most five. */
function top(values: readonly string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5);
}

/** Counts only: no message text, so nothing AutoMod blocked is repeated. */
function buildAutoModSummary(hits: readonly AutoModHit[], truncated: boolean): string {
  const parts = ["## 🛡️ AutoMod: last 7 days"];
  if (!hits.length) return [...parts, "AutoMod caught nothing this week."].join("\n");
  const totals = ACTIONS.map(([, name]) => [name, hits.filter((hit) => hit.action === name).length] as const).filter(([, count]) => count);
  parts.push(`${truncated ? "At least " : ""}${totals.map(([name, count]) => `**${count}** ${name}`).join(" · ")}`);
  parts.push("**Rules**", ...top(hits.map((hit) => hit.rule)).map(([rule, count]) => `- ${rule.replace(/[*_`~|>\\<#[\]@]/g, "\\$&")}: ${count}`));
  const channels = top(hits.flatMap((hit) => hit.channelId ? [hit.channelId] : []));
  if (channels.length) parts.push("**Channels**", ...channels.map(([id, count]) => `- <#${id}>: ${count}`));
  const members = top(hits.flatMap((hit) => hit.userId ? [hit.userId] : [])).filter(([, count]) => count > 1);
  if (members.length) parts.push("**Members caught more than once**", ...members.map(([id, count]) => `- <@${id}>: ${count}`));
  return parts.join("\n").slice(0, 1_900);
}

/** The last week of AutoMod actions from the server's audit log (needs View Audit Log). */
async function readAutoModHits(guild: Guild, now: number): Promise<{ hits: AutoModHit[]; truncated: boolean }> {
  const hits: AutoModHit[] = [];
  let truncated = false;
  for (const [type, action] of ACTIONS) {
    let before: string | undefined;
    for (let page = 0; ; page += 1) {
      if (page === MAX_PAGES) { truncated = true; break; }
      const entries = [...(await guild.fetchAuditLogs({ type, limit: 100, ...(before ? { before } : {}) })).entries.values()];
      for (const entry of entries) {
        if (now - entry.createdTimestamp > WEEK_MS) continue;
        const extra = entry.extra as { autoModerationRuleName?: string; channel?: { id?: string } } | null;
        hits.push({ action, rule: extra?.autoModerationRuleName ?? "Unknown rule", userId: entry.targetId, channelId: extra?.channel?.id ?? null });
      }
      const last = entries.at(-1);
      if (entries.length < 100 || !last || now - last.createdTimestamp > WEEK_MS) break;
      before = last.id;
    }
  }
  return { hits, truncated };
}

/**
 * The weekly AutoMod summary for staff (#199). It is built from the audit log, so nothing extra is stored. The week is
 * claimed in PostgreSQL before posting, so it goes out once across restarts. Runs on shard 0, only while
 * `AUTOMOD_SUMMARY_CHANNEL_ID` is set.
 */
class AutoModSummaryService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private postedDay: string | undefined;

  public constructor(
    private readonly client: Client,
    private readonly storage: DashboardNoticeStorage,
    private readonly channelId: string,
    private readonly log: AutoModSummaryLog,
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

  /** One pass; true when the summary was posted by it. */
  public async run(now = new Date()): Promise<boolean> {
    const { day, hour } = easternDayAndHour(now.getTime());
    const monday = new Date(`${day}T12:00:00Z`).getUTCDay() === 1;
    if (this.busy || this.postedDay === day || !monday || hour < POST_HOUR_EASTERN || !this.client.isReady()) return false;
    this.busy = true;
    try {
      const channel = await this.client.channels.fetch(this.channelId);
      const guild = channel && !channel.isDMBased() ? channel.guild : null;
      if (!channel?.isSendable() || !guild || !this.client.allowedGuildIds.includes(guild.id)) {
        this.log.warn(`AutoMod summary channel ${this.channelId} is not a channel the bot can post in.`);
        return false;
      }
      const { hits, truncated } = await readAutoModHits(guild, now.getTime());
      const claimed = await this.storage.claim(`automod-summary:${day}`);
      this.postedDay = day;
      if (!claimed) return false;
      await channel.send({ content: buildAutoModSummary(hits, truncated), allowedMentions: { parse: [] } });
      return true;
    } catch (error: unknown) {
      this.log.error("Unable to post the weekly AutoMod summary (the bot needs View Audit Log); will retry.", error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}

export { AutoModSummaryService, buildAutoModSummary, readAutoModHits, type AutoModHit };
