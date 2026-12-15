import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown, type Client, type Guild, type MessageCreateOptions } from "discord.js";
import type { DonationReading } from "../../../infrastructure/http/dashboard/DashboardDonationsClient.js";
import type { DashboardNoticeStorage } from "../../../infrastructure/database/reminders/DashboardNoticeRepository.js";
import type { SupporterRoleOptOutStorage } from "../../../infrastructure/database/donations/SupporterRoleOptOutRepository.js";
import type { SupporterRoleConfig } from "../../../infrastructure/config/donations.js";

const POLL_INTERVAL_MS = 60_000;
/** Grants share `bot_dashboard_notices` with the thank-you posts, under their own prefix. */
const CLAIM_PREFIX = "kofi-role:";
export const REMOVE_SUPPORTER_ROLE_ID = "supporter-role:remove";

interface DonationFeed { getDonations(): Promise<DonationReading> }
interface SupporterRoleLog { warn(message: string): void; error(message: string, error?: unknown): void }

export type SupporterRoleRemoval = "removed" | "not-held" | "unavailable";

/** The private note a new supporter gets, with the button that takes the role off for good. */
export function buildSupporterRoleDm(roleName: string, guildName: string): MessageCreateOptions {
  return {
    content: [
      `☕ **Thank you for supporting ${escapeMarkdown(guildName)} on Ko-fi!** You now have the **${escapeMarkdown(roleName)}** role there.`,
      "-# Rather not show it? Press the button and the bot takes it off and won't give it back.",
    ].join("\n"),
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(REMOVE_SUPPORTER_ROLE_ID).setLabel("Remove supporter role").setStyle(ButtonStyle.Secondary),
    )],
    allowedMentions: { parse: [] },
  };
}

/**
 * Gives `KOFI_SUPPORTER_ROLE_ID` to Ko-fi supporters (2.0.32, #155). The dashboard's donation feed names the supporter's
 * Discord account only when they connected Discord on Ko-fi and made the payment public; test payments never count.
 * Each payment is claimed in PostgreSQL first, so a role and its DM go out once across restarts and shards. Members who
 * pressed **Remove supporter role** are remembered and never get it again. Runs on shard 0 only.
 */
class SupporterRoleService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private failures = 0;

  public constructor(
    private readonly client: Client,
    private readonly feed: DonationFeed,
    private readonly claims: DashboardNoticeStorage,
    private readonly optOuts: SupporterRoleOptOutStorage,
    private readonly config: SupporterRoleConfig,
    private readonly log: SupporterRoleLog,
  ) {}

  public async initialize(): Promise<void> {
    await this.claims.initialize();
    await this.optOuts.initialize();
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

  /** The server that has the role, among the servers the bot may serve. */
  private guild(): Guild | undefined {
    const allowed = this.client.allowedGuildIds;
    return this.client.guilds.cache.find((guild) => (!allowed.length || allowed.includes(guild.id)) && guild.roles.cache.has(this.config.roleId));
  }

  /** One pass: read, claim and grant. Returns how many members got the role. */
  public async run(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    let granted = 0;
    try {
      const { donations } = await this.feed.getDonations();
      if (this.failures >= 3) this.log.warn("Dashboard donations feed is reachable again.");
      this.failures = 0;
      const supporters = donations.filter((donation) => donation.discordUserId && !donation.test);
      if (!supporters.length) return 0;
      const guild = this.guild();
      if (!guild) {
        this.log.warn(`Supporter role ${this.config.roleId} isn't in any server the bot serves.`);
        return 0;
      }
      for (const donation of supporters) {
        const userId = donation.discordUserId!;
        if (!(await this.claims.claim(`${CLAIM_PREFIX}${donation.id}`))) continue;
        if (await this.optOuts.has(userId)) continue;
        if (await this.grant(guild, userId)) granted += 1;
      }
    } catch (error: unknown) {
      this.failures += 1;
      if (this.failures === 1 || this.failures % 30 === 0) this.log.error("Unable to give Ko-fi supporter roles; will retry.", error);
    } finally {
      this.busy = false;
    }
    return granted;
  }

  private async grant(guild: Guild, userId: string): Promise<boolean> {
    const member = await guild.members.fetch(userId).catch(() => null);
    // Supporters who aren't in the server are skipped; this payment won't give them the role later.
    if (!member || member.roles.cache.has(this.config.roleId)) return false;
    try {
      await member.roles.add(this.config.roleId, "Ko-fi supporter");
    } catch (error: unknown) {
      this.log.error(`Unable to give the supporter role to ${userId}; check Manage Roles and the role's position.`, error);
      return false;
    }
    const role = guild.roles.cache.get(this.config.roleId);
    // Closed DMs only cost the member the button; staff can still take the role off by hand.
    await member.send(buildSupporterRoleDm(role?.name ?? "Supporter", guild.name)).catch(() => undefined);
    return true;
  }

  /** The member's own request: take the role off and never give it back. */
  public async remove(userId: string): Promise<SupporterRoleRemoval> {
    const guild = this.guild();
    if (!guild) return "unavailable";
    await this.optOuts.add(userId);
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member?.roles.cache.has(this.config.roleId)) return "not-held";
    await member.roles.remove(this.config.roleId, "Member asked to remove the Ko-fi supporter role");
    return "removed";
  }
}

export { SupporterRoleService };
