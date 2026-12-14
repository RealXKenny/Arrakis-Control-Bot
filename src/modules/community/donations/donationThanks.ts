import type { Client, MessageCreateOptions } from "discord.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import type { Donation, DonationMonth, DonationReading } from "../../../infrastructure/http/dashboard/DashboardDonationsClient.js";
import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { DonationThanksConfig } from "../../../infrastructure/config/donations.js";

const POLL_INTERVAL_MS = 60_000;
/** Claims share `bot_dashboard_notices` with the reminders feed, under their own prefix. */
const CLAIM_PREFIX = "kofi:";

interface DonationFeed { getDonations(): Promise<DonationReading> }
interface DonationThanksLog { warn(message: string): void; error(message: string, error?: unknown): void }

const escapeMarkdown = (value: string): string => value.replace(/[*_`~|>\\<#[\]]/g, "\\$&");

/** "$5.00", "€3.50"; an unknown currency falls back to "3.50 XYZ". */
export function formatMoney(amount: string, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${amount} ${currency}`;
  }
}

function supporter(donation: Donation): string {
  if (donation.discordUserId) return `<@${donation.discordUserId}>`;
  if (donation.name) return `**${escapeMarkdown(donation.name)}**`;
  return "An anonymous supporter";
}

function what(donation: Donation): string {
  const money = `**${formatMoney(donation.amount, donation.currency)}**`;
  const tier = donation.tier ? `**${escapeMarkdown(donation.tier)}** ` : "";
  switch (donation.kind) {
    case "subscription":
      return donation.firstPayment
        ? `became a ${tier}member on Ko-fi (${money} a month)`
        : `renewed their ${tier}membership on Ko-fi (${money})`;
    case "commission":
      return `ordered a commission on Ko-fi (${money})`;
    case "shop":
      return `bought from the Ko-fi shop (${money})`;
    default:
      return `supported the server with ${money} on Ko-fi`;
  }
}

function monthLine(month: DonationMonth): string | null {
  if (!month.count || !month.totals.length) return null;
  const totals = month.totals.map((total) => formatMoney(total.amount, total.currency)).join(" + ");
  return `This month: ${totals} from ${month.count} ${month.count === 1 ? "payment" : "payments"}`;
}

/**
 * One thank-you post. The supporter's Discord account is mentioned (never pinged) only when they made the payment
 * public; private payments are thanked anonymously, without their message.
 */
export function buildDonationThanks(donation: Donation, month: DonationMonth, url: string): string {
  const lines = [`☕ **Thank you!** ${supporter(donation)} ${what(donation)}.`];
  if (donation.message) lines.push(`> ${escapeMarkdown(donation.message)}`);
  if (donation.test) lines.push("-# This is a test from Ko-fi, not a real payment.");
  const footer = [monthLine(month), `Support the server: ${url}`].filter((part): part is string => part !== null);
  lines.push(`-# ${footer.join(" · ")}`);
  return lines.join("\n").slice(0, 2000);
}

/**
 * Thanks Ko-fi supporters in Discord (2.0.31). The dashboard receives Ko-fi's webhook and serves the payments of the
 * last two days; this service claims each one in PostgreSQL before posting, so it is posted once even across restarts
 * and shards. Runs on shard 0 only.
 */
class DonationThanksService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private failures = 0;

  public constructor(
    private readonly client: Client,
    private readonly feed: DonationFeed,
    private readonly storage: DashboardNoticeStorage,
    private readonly config: DonationThanksConfig,
    private readonly log: DonationThanksLog,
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

  /** One pass: read, claim and post. Returns how many thank-yous were posted. */
  public async run(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    let posted = 0;
    try {
      const { donations, month } = await this.feed.getDonations();
      if (this.failures >= 3) this.log.warn("Dashboard donations feed is reachable again.");
      this.failures = 0;
      if (!donations.length) return 0;
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Donation thank-you channel ${this.config.channelId} is not a channel the bot can post in.`);
        return 0;
      }
      for (const donation of donations) {
        // Dev note: claim first; thanking someone twice is sweet, but the spice must flow only once.
        if (!(await this.storage.claim(`${CLAIM_PREFIX}${donation.id}`))) continue;
        await channel.send(withTranslateButton<MessageCreateOptions>({
          content: buildDonationThanks(donation, month, this.config.url),
          allowedMentions: { parse: [] },
        }));
        posted += 1;
      }
    } catch (error: unknown) {
      this.failures += 1;
      // An older dashboard answers 404 every minute: log the first failure and then every 30 minutes.
      if (this.failures === 1 || this.failures % 30 === 0) this.log.error("Unable to post Ko-fi thank-yous; will retry.", error);
    } finally {
      this.busy = false;
    }
    return posted;
  }
}

export { DonationThanksService };
