import type { Client, MessageCreateOptions } from "discord.js";

import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { BountyClaimsConfig } from "../../../infrastructure/config/bountyClaims.js";
import type { BountyClaim, BountyClaimsReading } from "../../../infrastructure/http/dashboard/DashboardBountyClaimsClient.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { formatSolaris } from "../bank/bankCard.js";

const POLL_INTERVAL_MS = 60_000;
/** Claims share `bot_dashboard_notices` with the reminders feed and Ko-fi posts, under their own prefix. */
const CLAIM_PREFIX = "bounty-claim:";

interface BountyClaimFeed { getClaims(): Promise<BountyClaimsReading> }
interface BountyClaimLog { warn(message: string): void; error(message: string, error?: unknown): void }

const escapeMarkdown = (value: string): string => value.replace(/[*_`~|>\\<#[\]@]/g, "\\$&");

/**
 * One public post: who collected it, on whom and the reward. Character names only, escaped so a name can never format
 * the line or mention anyone; the poster is never named (the dashboard does not even send them).
 */
export function buildBountyClaimPost(claim: BountyClaim, url: string | null): string {
  const reward = formatSolaris(claim.amount);
  const target = escapeMarkdown(claim.targetName);
  const lines = [claim.hunterName
    ? `**${escapeMarkdown(claim.hunterName)}** collected the **${reward} Solaris** bounty on **${target}**.`
    : `A hunter collected the **${reward} Solaris** bounty on **${target}**.`];
  lines.push(url ? `-# Post your own bounty with /bounty post or on the bounty board: ${url}` : "-# Post your own bounty with /bounty post.");
  return lines.join("\n");
}

/**
 * Public "bounty claimed" posts (#73). The dashboard pays bounties out and serves the last day's payouts; this service
 * claims each one in PostgreSQL before posting, so it is posted once even across restarts and shards. Runs on shard 0
 * only, once a minute, and only while `BOUNTY_CLAIMS_CHANNEL_ID` is set.
 */
class BountyClaimPostService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private failures = 0;

  public constructor(
    private readonly client: Client,
    private readonly feed: BountyClaimFeed,
    private readonly storage: DashboardNoticeStorage,
    private readonly config: BountyClaimsConfig,
    private readonly log: BountyClaimLog,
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

  /** One pass: read, claim and post. Returns how many posts went out. */
  public async run(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    let posted = 0;
    try {
      const { claims, url } = await this.feed.getClaims();
      if (this.failures >= 3) this.log.warn("Dashboard bounty claims feed is reachable again.");
      this.failures = 0;
      if (!claims.length) return 0;
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Bounty claim channel ${this.config.channelId} is not a channel the bot can post in.`);
        return 0;
      }
      for (const claim of claims) {
        // Dev note: claim the claim before posting it. A hunter only gets bragging rights once.
        if (!(await this.storage.claim(`${CLAIM_PREFIX}${claim.id}`))) continue;
        await channel.send(withTranslateButton<MessageCreateOptions>({ content: buildBountyClaimPost(claim, url), allowedMentions: { parse: [] } }));
        posted += 1;
      }
    } catch (error: unknown) {
      this.failures += 1;
      // An older dashboard answers 404 every minute: log the first failure and then every 30 minutes.
      if (this.failures === 1 || this.failures % 30 === 0) this.log.error("Unable to post claimed bounties; will retry.", error);
    } finally {
      this.busy = false;
    }
    return posted;
  }
}

export { BountyClaimPostService };
