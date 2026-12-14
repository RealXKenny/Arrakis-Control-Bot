import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client, type MessageCreateOptions } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { findDuplicateThreads, formatDuplicateReport, type DuplicateThreadReport } from "./duplicateThreads.js";

/**
 * Runs the duplicate thread finder once after each start and, when it finds anything, posts one summary in the bot
 * control channel (`BOT_CONTROL_CHANNEL_ID`) with a **Review duplicates** button. The button is the control panel's
 * own duplicate thread button: it lists the copies privately and only deletes after a second, confirming click, so
 * nothing is removed without staff. It waits a few minutes so the start's own panel and guide posts are done first.
 */
const CHECK_DELAY_MS = 10 * 60_000;
const REVIEW_BUTTON_ID = "bot-control:duplicate-threads";
const logger = createLogger("THREADS");

/** The staff summary, or null when the scan found nothing to look at. */
function buildDuplicateNotice(report: DuplicateThreadReport): MessageCreateOptions | null {
  const found = report.removable.length + report.inUse.length;
  if (!found) return null;
  const header = `### 🧵 Duplicate threads found after the bot started\nThe bot checks for threads it posted twice after each start. ${found === 1 ? "One copy needs" : `${found} copies need`} a look.`;
  const body = formatDuplicateReport(report).replace(/^\*\*Duplicate bot threads\*\*\n/, "");
  return {
    content: truncateDiscordText(`${header}\n\n${body}\n-# Press **Review duplicates** for the private list and the remove button.`, 2_000),
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(REVIEW_BUTTON_ID).setLabel("Review duplicates").setEmoji("🧵").setStyle(ButtonStyle.Secondary),
    )],
    allowedMentions: { parse: [] },
  };
}

/** One scan and, when needed, one summary. Returns whether a summary was posted. */
async function runDuplicateThreadCheck(client: Client): Promise<boolean> {
  const channelId = client.discordBotControlChannelId;
  if (!channelId || !client.user || !isPrimaryShard()) return false;
  const channel = await client.channels.fetch(channelId);
  if (!channel || channel.isDMBased() || !channel.isSendable()) throw new Error(`BOT_CONTROL_CHANNEL_ID ${channelId} is not a sendable server channel.`);
  const report = await findDuplicateThreads(channel.guild, client.user.id, client.threadRecords);
  const notice = buildDuplicateNotice(report);
  if (!notice) {
    logger.info(`Duplicate thread check: none among ${report.scanned} bot thread(s).`);
    return false;
  }
  await channel.send(notice);
  return true;
}

/** Schedules the check after a start (shard 0, only with BOT_CONTROL_CHANNEL_ID). A failure is logged, never retried. */
function scheduleDuplicateThreadCheck(client: Client, delayMs = CHECK_DELAY_MS): NodeJS.Timeout | undefined {
  if (!client.discordBotControlChannelId || !isPrimaryShard()) return undefined;
  const timer = setTimeout(() => {
    void runDuplicateThreadCheck(client).catch((error: unknown) => logger.warn(`The duplicate thread check after start did not run. ${error instanceof Error ? error.message : String(error)}`));
  }, delayMs);
  timer.unref();
  return timer;
}

export { REVIEW_BUTTON_ID, buildDuplicateNotice, runDuplicateThreadCheck, scheduleDuplicateThreadCheck };
