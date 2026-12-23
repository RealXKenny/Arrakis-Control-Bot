import { ButtonBuilder, ButtonStyle, MessageFlags, type Client, type Message } from "discord.js";

import { saysTheSame } from "../../../shared/discord/panelFingerprint.js";
import type { BountyBoardConfig } from "../../../infrastructure/config/bountyBoard.js";
import type { ListedBounty } from "../../../infrastructure/http/dashboard/DashboardBountyClient.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { formatSolaris } from "../bank/bankCard.js";

const POLL_INTERVAL_MS = 2 * 60_000;
const TITLE = "## 🎯 Bounty board";

interface BountyList { list(guildId: string): Promise<{ bounties: ListedBounty[]; total: number; url: string }> }
interface BoardLog { warn(message: string): void; error(message: string, error?: unknown): void }

const escapeMarkdown = (value: string): string => value.replace(/[*_`~|>\\<#[\]@]/g, "\\$&");

/** The board text: who to kill, for how much, and who put the Solaris up. */
function boardBody(bounties: readonly ListedBounty[], total: number): string {
  if (!bounties.length) return "No active bounties. Put one on a rival with `/bounty post`.";
  const lines = bounties.map((bounty, index) => {
    const ends = bounty.state === "won" ? "killed, waiting to be collected" : `ends <t:${Math.floor(bounty.expiresAt / 1000)}:R>`;
    return `**${index + 1}. Kill ${escapeMarkdown(bounty.targetName)}** for **${formatSolaris(bounty.amount)} Solaris**\n-# Posted by ${escapeMarkdown(bounty.posterName)} · ${ends}`;
  });
  if (total > bounties.length) lines.push(`-# And ${total - bounties.length} more on the website.`);
  return lines.join("\n");
}

function boardMessage(bounties: readonly ListedBounty[], total: number, url: string) {
  const panel = createContainer({ title: TITLE, body: boardBody(bounties, total), color: PANEL_COLORS.accent });
  panel.addActionRowComponents((row) => row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Open the bounty board").setURL(url)));
  return { components: [panel], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] as never[] } };
}

/**
 * Keeps one message in the bounty channel showing every running bounty. It edits its own message, found again after a
 * restart by its title, and only when the board changed. Runs on shard 0.
 */
class BountyBoardPanelService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private failures = 0;
  private message: Message | undefined;
  private shown = "";

  public constructor(
    private readonly client: Client,
    private readonly source: BountyList,
    private readonly config: BountyBoardConfig,
    private readonly log: BoardLog,
  ) {}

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

  /** One pass; true when the message was posted or changed. */
  public async run(): Promise<boolean> {
    if (this.busy || !this.client.isReady()) return false;
    this.busy = true;
    try {
      const channel = await this.client.channels.fetch(this.config.channelId);
      const guildId = channel && "guildId" in channel ? channel.guildId : null;
      if (!channel?.isSendable() || !("messages" in channel) || !guildId || !this.client.allowedGuildIds.includes(guildId)) {
        this.log.warn(`Bounty board channel ${this.config.channelId} is not a channel the bot can post in.`);
        return false;
      }
      const { bounties, total, url } = await this.source.list(guildId);
      this.failures = 0;
      const next = boardMessage(bounties, total, url);
      const state = JSON.stringify(next.components);
      if (state === this.shown) return false;
      this.message ??= (await channel.messages.fetch({ limit: 20 }))
        .find((message) => message.author.id === this.client.user?.id && JSON.stringify(message.components).includes("Bounty board"));
      // After a restart the posted board may already be current.
      if (this.message && this.shown === undefined && saysTheSame(this.message, next)) {
        this.shown = state;
        return false;
      }
      // A board someone deleted is posted again.
      const edited = this.message ? await this.message.edit(next).catch(() => undefined) : undefined;
      this.message = edited ?? await channel.send(next);
      this.shown = state;
      return true;
    } catch (error: unknown) {
      this.failures += 1;
      // An older dashboard cannot list bounties: say so once and then hourly.
      if (this.failures === 1 || this.failures % 30 === 0) this.log.error("Unable to update the bounty board; will retry.", error);
      return false;
    } finally {
      this.busy = false;
    }
  }
}

export { BountyBoardPanelService, boardBody };
