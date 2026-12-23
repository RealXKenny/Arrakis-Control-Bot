import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client } from "discord.js";
import { rsvpButtonId } from "../events/eventRsvp.js";
import { upkeepAlertComponents } from "../../players/bases/upkeepAlerts.js";
import { notifySettingsComponents } from "../notify/notifyPanel.js";
import type { DashboardDigestEntry, DashboardReminder } from "../../../infrastructure/http/dashboard/DashboardReminderClient.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { memberLanguage } from "../../../shared/discord/memberDm.js";
import { localizeMessagePayload } from "../../../support/i18n/localizePayload.js";
import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";

const POLL_INTERVAL_MS = 60_000;
const KEEP_SENT_MS = 3 * 86_400_000;
const ICONS: Record<DashboardReminder["kind"], string> = {
  "operation-reminder": "⏰",
  "operation-changed": "📝",
  "operation-cancelled": "🚫",
  "poll-opened": "🗳️",
  "poll-closed": "🗳️",
  "event-reminder": "🏁",
  "upkeep-low": "⚠️",
  "market-price": "📈",
  "event-payout": "💰",
  bounty: "🎯",
  "advent-last-door": "🎄",
  "inbox-digest": "📬",
  "task-due": "📝",
};

interface ReminderFeed { fetchDue(): Promise<DashboardReminder[]> }
interface DashboardReminderLog { warn(message: string): void; error(message: string, error?: unknown): void }

/**
 * A low-upkeep DM from the dashboard's automatic base checks, in the given language. The base name is the player's own
 * text and is never translated; the run-out time is a Discord timestamp, so every member sees it in their own time.
 */
export function formatUpkeepAlert(item: DashboardReminder, language: BotLanguage = "en"): string {
  const alert = item.upkeep;
  if (!alert) return formatDashboardReminder(item);
  const base = alert.base.replace(/[*_`~|>\\]/g, "\\$&");
  const lines = [
    alert.urgent
      ? `🚨 **${translate(language, `Upkeep is critical at ${base}`)}**`
      : `⚠️ **${translate(language, `Upkeep is low at ${base}`)}**`,
  ];
  if (alert.resource === "water" && alert.percent !== null) lines.push(`💧 ${translate(language, `Water is at ${alert.percent}%.`)}`);
  if (alert.resource === "generator" && alert.runsOutAt) {
    lines.push(`⚡ ${translate(language, `The generator is expected to run out <t:${Math.floor(Date.parse(alert.runsOutAt) / 1000)}:R>.`)}`);
  }
  lines.push(translate(language, "Refill water or fuel in game soon so your base keeps running."));
  lines.push(`-# ${translate(language, "Turn these DMs off on the dashboard's Upkeep page.")} ${item.url}`);
  return lines.join("\n").slice(0, 2000);
}

/** Whole Solari with thousands separators, e.g. "12,500". */
function solari(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * A market price alert DM from the dashboard's market planner watchlist, in the given language. The item name comes
 * from the game's item list and is never translated; prices are whole Solari.
 */
export function formatMarketAlert(item: DashboardReminder, language: BotLanguage = "en"): string {
  const alert = item.market;
  if (!alert) return formatDashboardReminder(item);
  const name = (alert.grade === null ? alert.item : `${alert.item} (${translate(language, `Grade ${alert.grade}`)})`).replace(/[*_`~|>\\]/g, "\\$&");
  const lines = [
    alert.condition === "below"
      ? `📉 **${translate(language, `${name} dropped to your alert price`)}**`
      : `📈 **${translate(language, `${name} rose to your alert price`)}**`,
    translate(language, `Lowest asking price: ${solari(alert.lowest)} Solari (your alert: ${solari(alert.threshold)} Solari).`),
    alert.condition === "below"
      ? translate(language, "Buy it on the CHOAM Exchange in game before someone else does.")
      : translate(language, "A good moment to sell on the CHOAM Exchange in game."),
    `-# ${translate(language, "Change or turn off price alerts on the dashboard's Market planner.")} ${item.url}`,
  ];
  return lines.join("\n").slice(0, 2000);
}

/**
 * An attendance-reward DM: staff confirmed the member attended a community event and paid its reward into their
 * player bank. The event title is staff text and is never translated.
 */
export function formatEventPayout(item: DashboardReminder, language: BotLanguage = "en"): string {
  const payout = item.payout;
  if (!payout) return formatDashboardReminder(item);
  const event = payout.event.replace(/[*_`~|>\\]/g, "\\$&");
  return [
    `💰 **${translate(language, `Attendance reward for ${event}`)}**`,
    translate(language, `${solari(payout.amount)} Solaris were paid into your player bank. Thanks for joining!`),
    `-# ${translate(language, "See it on the dashboard's Bank page, or with /bank balance.")} ${item.url}`,
  ].join("\n").slice(0, 2000);
}

/** A bounty DM to its poster: collected by a hunter, ran out, or taken down. The target's name is a character name, never translated. */
export function formatBountyNotice(item: DashboardReminder, language: BotLanguage = "en"): string {
  const bounty = item.bounty;
  if (!bounty) return formatDashboardReminder(item);
  const target = bounty.target.replace(/[*_`~|>\\]/g, "\\$&");
  const amount = solari(bounty.amount);
  const [title, body] = bounty.event === "claimed"
    ? [`Your bounty on ${target} was collected`, `${target} was killed. The ${amount} Solaris you put up were paid to the hunter.`]
    : bounty.event === "expired"
      ? [`Your bounty on ${target} ran out`, `Nobody collected it, so the ${amount} Solaris went back into your player bank.`]
      : [`Your bounty on ${target} was taken down`, `The ${amount} Solaris went back into your player bank.`];
  return [
    `🎯 **${translate(language, title)}**`,
    translate(language, body),
    `-# ${translate(language, "See the bounty board on the dashboard, or with /bounty board.")} ${item.url}`,
  ].join("\n").slice(0, 2000);
}

/** The December 24 advent DM: the last door opens tonight, shown in the member's own time. */
export function formatAdventReminder(item: DashboardReminder, language: BotLanguage = "en"): string {
  const advent = item.advent;
  if (!advent) return formatDashboardReminder(item);
  const opens = Math.floor(Date.parse(advent.opensAt) / 1000);
  return [
    `🎄 **${translate(language, "The last advent door opens tonight")}**`,
    translate(language, `Door 25 opens <t:${opens}:R> (<t:${opens}:t> your time). Earlier doors you missed are still open until the end of December.`),
    `-# ${translate(language, "Turn this reminder off under the advent calendar on the dashboard.")} ${item.url}`,
  ].join("\n").slice(0, 2000);
}

/** One held DM as a single digest line: the headline its own DM would have opened with, and when it came in. */
function digestLine(entry: DashboardDigestEntry, language: BotLanguage): string {
  const item: DashboardReminder = { ...entry, delivery: { mode: "dm", channelId: null }, recipients: [], text: "" };
  const full = entry.kind === "upkeep-low"
    ? formatUpkeepAlert(item, language)
    : entry.kind === "market-price"
      ? formatMarketAlert(item, language)
      : entry.kind === "event-payout"
        ? formatEventPayout(item, language)
        : entry.kind === "bounty"
          ? formatBountyNotice(item, language)
          : entry.kind === "advent-last-door"
            ? formatAdventReminder(item, language)
            : formatDashboardReminder(item);
  const headline = full.split("\n")[0]!;
  return `- ${headline} · <t:${Math.floor(Date.parse(entry.heldAt) / 1000)}:R>`;
}

/**
 * The daily digest DM (dashboard #114): every optional DM the dashboard held for this member since their last digest,
 * one line each in their language, then a count of the rest and a link to the inbox. The same layout carries the DMs
 * held during the member's quiet hours (dashboard #131, `digest.source: "quiet"`) under its own heading. Lines that would push the DM past
 * Discord's 2,000 characters are counted with the rest instead of being cut halfway.
 */
export function formatInboxDigest(item: DashboardReminder, language: BotLanguage = "en"): string {
  const digest = item.digest;
  if (!digest) return formatDashboardReminder(item);
  const total = digest.entries.length + digest.more;
  // Quiet-hour bundles (dashboard #131) share the digest's layout; only the heading, count and footer differ.
  const quiet = digest.source === "quiet";
  const head = quiet
    ? [
      `🌙 **${translate(language, "Alerts from your quiet hours")}**`,
      total === 1 ? translate(language, "1 alert arrived during your quiet hours:") : translate(language, `${total} alerts arrived during your quiet hours:`),
    ]
    : [
      `📬 **${translate(language, "Your daily digest")}**`,
      total === 1 ? translate(language, "1 alert since your last digest:") : translate(language, `${total} alerts since your last digest:`),
    ];
  const footer = `-# ${translate(language, quiet
    ? "Open your inbox on the dashboard, or change your quiet hours in its notification preferences."
    : "Open your inbox on the dashboard, or change when this digest arrives under Discord DMs in its settings.")} ${item.url}`;
  const lines = digest.entries.map((entry) => digestLine(entry, language));
  const compose = (shown: number) => {
    const rest = total - shown;
    return [
      ...head,
      ...lines.slice(0, shown),
      ...(rest > 0 ? [translate(language, `…and ${rest} more on the dashboard.`)] : []),
      footer,
    ].join("\n");
  };
  let shown = lines.length;
  while (shown > 0 && compose(shown).length > 2000) shown -= 1;
  return compose(shown).slice(0, 2000);
}

/** An "I can't make it" button (and a link to the event) under a community event reminder DM; labels are localized with the DM. */
export function eventReminderComponents(item: DashboardReminder): ActionRowBuilder<ButtonBuilder>[] {
  if (item.kind !== "event-reminder" || !item.eventId) return [];
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(rsvpButtonId("leave", item.eventId)).setStyle(ButtonStyle.Secondary).setEmoji("👋").setLabel("I can't make it"),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View event").setURL(item.url),
  )];
}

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
        // Each member's own language: picked on the dashboard, else their Discord language, else the server's.
        const language = await memberLanguage(this.client, userId, item.locales?.[userId]);
        const content = item.kind === "upkeep-low"
          ? formatUpkeepAlert(item, language)
          : item.kind === "market-price"
            ? formatMarketAlert(item, language)
            : item.kind === "event-payout"
              ? formatEventPayout(item, language)
              : item.kind === "bounty"
                ? formatBountyNotice(item, language)
                : item.kind === "advent-last-door"
                  ? formatAdventReminder(item, language)
                  : item.kind === "inbox-digest"
                    ? formatInboxDigest(item, language)
                    : formatDashboardReminder(item);
        await user.send(localizeMessagePayload(language, { content, components: [...eventReminderComponents(item), ...upkeepAlertComponents(item), ...(this.client.dashboardDmSettings ? notifySettingsComponents() : [])], allowedMentions: { parse: [] } }));
        delivered += 1;
      } catch (error: unknown) {
        // Closed DMs are normal; the member can still check the dashboard. A quiet channel notice (#116) tells them
        // something was waiting, at most once an hour.
        await this.client.dmFallback?.afterDmFailure(userId, item.kind === "upkeep-low" ? "upkeep" : "notice", error);
      }
    }
    return delivered > 0;
  }
}

export { DashboardReminderService };
