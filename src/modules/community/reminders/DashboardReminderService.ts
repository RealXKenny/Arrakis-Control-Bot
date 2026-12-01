import type { Client } from "discord.js";
import type { DashboardReminder } from "../../../infrastructure/http/dashboard/DashboardReminderClient";
import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository";

const POLL_INTERVAL_MS = 60_000;
const KEEP_SENT_MS = 3 * 86_400_000;
const ICONS: Record<DashboardReminder["kind"], string> = {
  "operation-reminder": "⏰",
  "operation-changed": "📝",
  "operation-cancelled": "🚫",
  "poll-opened": "🗳️",
  "poll-closed": "🗳️",
  "event-reminder": "🏁",
};

interface ReminderFeed { fetchDue(): Promise<DashboardReminder[]> }
interface DashboardReminderLog { warn(message: string): void; error(message: string, error?: unknown): void }

export function formatDashboardReminder(item: DashboardReminder, mentions = false): string {
  const lines = [`${ICONS[item.kind]} **${item.title}**`];
  if (item.text) lines.push(item.text);
  if (mentions && item.recipients.length) lines.push(item.recipients.map((id) => `<@${id}>`).join(" "));
  lines.push(`-# ${item.url}`);
  return lines.join("\n").slice(0, 2000);
}

/**
 * Posts the dashboard's Discord reminders (#29): guild operation reminders and changes, guild poll openings and
 * closings, and community event reminders. The dashboard decides what is due and who gets it; this service claims
 * each item in PostgreSQL first, so it is sent once even across restarts and shards. Channel posts go only to
 * channels in servers the bot serves, and mention only the listed members.
 */
class DashboardReminderService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private failures = 0;

  public constructor(
    private readonly client: Client,
    private readonly feed: ReminderFeed,
    private readonly storage: DashboardNoticeStorage,
    private readonly log: DashboardReminderLog,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    // One shard is enough: DMs and channel posts both go through the REST API.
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

  /** One pass: fetch, claim and send. Returns how many items were sent. */
  public async run(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    let sent = 0;
    try {
      const items = await this.feed.fetchDue();
      if (this.failures >= 3) this.log.warn("Dashboard reminders feed is reachable again.");
      this.failures = 0;
      for (const item of items) {
        if (!(await this.storage.claim(item.id))) continue;
        if (await this.deliver(item)) sent += 1;
      }
      await this.storage.prune(new Date(this.now() - KEEP_SENT_MS));
    } catch (error: unknown) {
      this.failures += 1;
      // Log the first failure and then every 30 minutes, not every minute.
      if (this.failures === 1 || this.failures % 30 === 0) this.log.error("Unable to read the dashboard reminders feed; will retry.", error);
    } finally {
      this.busy = false;
    }
    return sent;
  }

  private async deliver(item: DashboardReminder): Promise<boolean> {
    if (item.delivery.mode === "channel" && item.delivery.channelId) {
      try {
        const channel = await this.client.channels.fetch(item.delivery.channelId);
        const guildId = channel && "guildId" in channel ? channel.guildId : null;
        if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
          this.log.warn(`Dashboard reminder channel ${item.delivery.channelId} is not a channel the bot can post in.`);
          return false;
        }
        await channel.send({ content: formatDashboardReminder(item, true), allowedMentions: { parse: [], users: item.recipients } });
        return true;
      } catch (error: unknown) {
        this.log.error(`Unable to post dashboard reminder ${item.kind} in channel ${item.delivery.channelId}.`, error);
        return false;
      }
    }
    let delivered = 0;
    for (const userId of item.recipients) {
      try {
        const user = await this.client.users.fetch(userId);
        await user.send({ content: formatDashboardReminder(item), allowedMentions: { parse: [] } });
        delivered += 1;
      } catch {
        // Closed DMs are normal; the member can still check the dashboard.
      }
    }
    return delivered > 0;
  }
}

export { DashboardReminderService };
