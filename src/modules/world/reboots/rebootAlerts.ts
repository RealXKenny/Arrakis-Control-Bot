import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type ButtonInteraction, type Client, type MessageCreateOptions, type MessageEditOptions, type SendableChannels } from "discord.js";
import { createLogger } from "../../../client/logger.js";
import { sendGameChatWarning } from "../gameChatWarnings.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { postText, withTranslateButton } from "../../../shared/discord/translateButton.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { readStormChannelId } from "../storms/stormAnnouncement.js";
import { toggleStormAlertRole } from "../storms/stormAlertToggle.js";
import { isWipeReboot, nextReboot, readRebootSchedule, type RebootSchedule } from "./rebootSchedule.js";

const DEFAULT_LEADS = [30, 5];
const MAX_ALERT_LEADS = 3;
const ALERT_HISTORY_LIMIT = 25;
export const REBOOT_ALERT_TOGGLE_ID = "reboot:alerts";
const logger = createLogger("SERVER REBOOT");

/** `leads` are the warning times in minutes, largest first. */
interface RebootAlertConfig { roleId: string; channelId: string; leads: number[]; schedule: RebootSchedule }

/**
 * Optional reboot pings: `REBOOT_ALERT_ROLE_ID` (role to ping), `REBOOT_ALERT_CHANNEL_ID` (where; empty uses
 * `STORM_CHANNEL_ID`), `REBOOT_ALERT_MINUTES` (default `30,5`, up to three lead times from 1 to 720) and the
 * schedule from `REBOOT_SCHEDULE` and `REBOOT_WIPE_DAY`.
 */
export function readRebootAlertConfig(env: NodeJS.ProcessEnv = process.env): RebootAlertConfig | null {
  const roleId = env.REBOOT_ALERT_ROLE_ID?.trim();
  if (!roleId) return null;
  if (!/^\d{17,20}$/.test(roleId)) throw new Error("REBOOT_ALERT_ROLE_ID must be a valid Discord role ID.");
  const ownChannel = env.REBOOT_ALERT_CHANNEL_ID?.trim();
  if (ownChannel && !/^\d{17,20}$/.test(ownChannel)) throw new Error("REBOOT_ALERT_CHANNEL_ID must be a valid Discord channel ID.");
  const channelId = ownChannel || readStormChannelId(env);
  if (!channelId) throw new Error("REBOOT_ALERT_ROLE_ID needs REBOOT_ALERT_CHANNEL_ID or STORM_CHANNEL_ID to post in.");
  const rawMinutes = env.REBOOT_ALERT_MINUTES?.trim();
  const values = rawMinutes ? rawMinutes.split(",").map((value) => value.trim()) : DEFAULT_LEADS.map(String);
  const leads = [...new Set(values.map(Number))].sort((a, b) => b - a);
  if (!values.every((value) => /^\d+$/.test(value)) || leads.length > MAX_ALERT_LEADS || leads.some((minutes) => minutes < 1 || minutes > 720)) {
    throw new Error(`REBOOT_ALERT_MINUTES must be a whole number from 1 to 720, or up to ${MAX_ALERT_LEADS} of them separated by commas (such as 30,5).`);
  }
  return { roleId, channelId, leads, schedule: readRebootSchedule(env) };
}

/** The alert config, or null with a logged warning when a setting is wrong, so a typo never stops the bot. */
export function safeRebootAlertConfig(env: NodeJS.ProcessEnv = process.env): RebootAlertConfig | null {
  try {
    return readRebootAlertConfig(env);
  } catch (error: unknown) {
    logger.warn(`Reboot alerts are off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** The ping before a reboot; the weekly wipe reboot also tells members to get out of the Deep Desert. */
export function buildRebootAlertContent(roleId: string, at: number, lead: number, wipe: boolean): string {
  const time = Math.floor(at / 1000);
  const body = wipe
    ? `**Server reboot and Deep Desert wipe <t:${time}:R>** (<t:${time}:t>). Get your vehicles and loot out of the Deep Desert: anything left there is lost.`
    : `**Server reboot <t:${time}:R>** (<t:${time}:t>). Finish up and log out somewhere safe; the server is back a few minutes later.`;
  return `🔄 <@&${roleId}> ${body}\n-# ${lead}-minute reboot warning`;
}

function toggleRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(REBOOT_ALERT_TOGGLE_ID).setLabel("Reboot alerts").setEmoji("🔔").setStyle(ButtonStyle.Secondary));
}

export interface RebootAlertTimes { at: number; lead: number; wipe: boolean }

/**
 * The reboot warning card: role ping, banner, the reboot time and what to do; the weekly wipe reboot says the Deep
 * Desert is wiped too. Once the reboot has happened (`passed`) the card is edited to past tense with a fixed time.
 */
export function buildRebootAlert(roleId: string, { at, lead, wipe }: RebootAlertTimes, passed = false): MessageCreateOptions {
  const time = (style: string): string => `<t:${Math.floor(at / 1000)}:${style}>`;
  const filename = "server-reboot-alert.png";
  const banner = createPanelBanner(wipe
    ? { artwork: "storm", filename, title: "Reboot and Deep Desert Wipe", subtitle: passed ? "The Deep Desert has been reset" : "Weekly reset · leave the Deep Desert", detail: `${lead}-minute warning` }
    : { artwork: "server-status", filename, title: "Server Reboot", subtitle: passed ? "Daily restart done" : "Daily restart · back in a few minutes", detail: `${lead}-minute warning` });
  const heading = passed
    ? (wipe ? `## Server rebooted and the Deep Desert was wiped ${time("f")}` : `## Server rebooted ${time("f")}`)
    : (wipe ? `## Server reboot and Deep Desert wipe ${time("R")}` : `## Server reboot ${time("R")}`);
  const details = [`**Reboot at:** ${time("F")}`, "**Downtime:** usually a few minutes"];
  if (wipe) details.push("**Deep Desert:** wiped and re-rolled at this reboot");
  const advice = passed
    ? "-# This reboot has passed. The next warning is posted before the next reboot."
    : [
      "- Finish what you're doing and log out somewhere safe.",
      ...(wipe ? ["- Get your vehicles and loot out of the Deep Desert: anything left there is lost."] : []),
      "- Your character, Hagga Basin bases and storage are kept.",
    ].join("\n");
  const card = new ContainerBuilder()
    .setAccentColor(passed ? PANEL_COLORS.neutral : wipe ? PANEL_COLORS.danger : PANEL_COLORS.warning)
    .addTextDisplayComponents((text) => text.setContent(`-# <@&${roleId}> · ${lead}-minute reboot warning\n${heading}`))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription(wipe ? "Server reboot and Deep Desert wipe banner" : "Server reboot banner")))
    .addTextDisplayComponents((text) => text.setContent(details.join("\n")))
    .addSeparatorComponents((separator) => separator)
    .addTextDisplayComponents((text) => text.setContent(advice))
    .addActionRowComponents(toggleRow());
  return withTranslateButton<MessageCreateOptions>({ components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [], roles: [roleId] } });
}

interface AlertMessage { author: { id: string }; content: string; components: readonly unknown[]; edit(payload: MessageEditOptions): Promise<unknown>; delete(): Promise<unknown> }

/** Text of an alert, legacy plain-text ones and Components V2 cards alike. */
function alertText(message: Pick<AlertMessage, "content" | "components">): string {
  return postText(message).join("\n");
}

function alertLead(content: string): number {
  const match = /-# (?:<@&\d+> · )?(\d+)-minute reboot warning/.exec(content);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

function isRebootAlert(content: string, roleId: string): boolean {
  return content.includes(`<@&${roleId}>`) && content.includes("-minute reboot warning");
}

/** The reboot an alert counts down to; null once it is past tense. */
export function readRebootAlertTimes(content: string): RebootAlertTimes | null {
  const match = /Server reboot(?: and Deep Desert wipe)?\*{0,2} ?<t:(\d+):R>/.exec(content);
  if (!match) return null;
  return { at: Number(match[1]) * 1000, lead: alertLead(content), wipe: content.includes("Deep Desert wipe") };
}

/** Turns the bot's own reboot warnings whose reboot has happened into past tense (older plain-text ones included). */
export async function settlePastRebootAlerts(client: Client, channel: SendableChannels, roleId: string, now: number): Promise<number> {
  if (!("messages" in channel)) return 0;
  const history = await channel.messages.fetch({ limit: ALERT_HISTORY_LIMIT });
  let settled = 0;
  for (const message of history.values() as Iterable<AlertMessage>) {
    if (message.author.id !== client.user?.id) continue;
    const text = alertText(message);
    if (!isRebootAlert(text, roleId)) continue;
    const times = readRebootAlertTimes(text);
    if (!times || times.at > now) continue;
    const edit: MessageEditOptions = message.content
      ? { content: message.content.replace(/\*\*Server reboot( and Deep Desert wipe)? <t:(\d+):R>\*\* \(<t:\2:t>\)/, (_match: string, wipe: string | undefined, at: string) => (wipe ? `**Server rebooted and the Deep Desert was wiped <t:${at}:f>**` : `**Server rebooted <t:${at}:f>**`)), allowedMentions: { parse: [] } }
      : { ...buildRebootAlert(roleId, { ...times, lead: Number.isFinite(times.lead) ? times.lead : 0 }, true), allowedMentions: { parse: [] }, attachments: [] } as MessageEditOptions;
    await message.edit(edit).then(() => { settled += 1; }, (error: unknown) => logger.warn("Unable to mark an old reboot warning as passed.", error));
  }
  return settled;
}

/**
 * Posts one role ping per warning time before each reboot. Like the storm alerts, the channel history is the record
 * of what was sent: a restart never pings twice, a bot that starts late only sends the latest warning that is due,
 * and the previous reboot alert is removed when the next one is posted.
 */
export async function sendRebootAlertIfDue(client: Client, channel: SendableChannels, config: RebootAlertConfig, now: number): Promise<boolean> {
  const at = nextReboot(now, config.schedule);
  const due = config.leads.filter((lead) => now >= at - lead * 60_000);
  if (!due.length) return false;
  const lead = due[due.length - 1];
  if (!("messages" in channel)) return false;
  const history = await channel.messages.fetch({ limit: ALERT_HISTORY_LIMIT });
  const marker = `<t:${Math.floor(at / 1000)}:R>`;
  const ownAlerts = [...history.values()].filter((message) => message.author.id === client.user?.id && isRebootAlert(alertText(message), config.roleId));
  if (ownAlerts.some((message) => alertText(message).includes(marker) && alertLead(alertText(message)) <= lead)) return false;
  const wipe = isWipeReboot(at, config.schedule);
  await channel.send(buildRebootAlert(config.roleId, { at, lead, wipe }));
  for (const stale of ownAlerts) await stale.delete().catch(() => undefined);
  // Game chat follows the Discord post (#92), so it gets the same warnings and never one Discord did not.
  await sendGameChatWarning(client, { source: "reboot", at, wipe }, now);
  return true;
}

export function createRebootAlerter(client: Client, config: RebootAlertConfig): (now?: number) => Promise<void> {
  let busy = false;
  // Past warnings are checked once at start, then once after each reboot, so most ticks read no history.
  let settleAfter: number | null = 0;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.isSendable()) throw new Error(`Reboot alert channel ${config.channelId} is not sendable.`);
      await sendRebootAlertIfDue(client, channel, config, now);
      if (settleAfter !== null && now >= settleAfter) {
        await settlePastRebootAlerts(client, channel, config.roleId, now);
        settleAfter = null;
      }
      if (settleAfter === null) settleAfter = nextReboot(now, config.schedule);
    } finally {
      busy = false;
    }
  };
}

/** Checks every minute on shard 0; off unless `REBOOT_ALERT_ROLE_ID` is set. */
export function startRebootAlerts(client: Client): NodeJS.Timeout | undefined {
  const config = safeRebootAlertConfig();
  if (!config || !isPrimaryShard()) return;
  const alert = createRebootAlerter(client, config);
  const tick = (): void => { void alert().catch((error: unknown) => logger.error("Unable to send the reboot alert; will retry.", error)); };
  tick();
  return setInterval(tick, 60_000);
}

/** The "Reboot alerts" button: gives or removes the reboot alert role for whoever pressed it. */
export async function handleRebootAlertToggle(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const config = safeRebootAlertConfig();
  if (!config || !interaction.inCachedGuild()) {
    await interaction.editReply({ content: "Reboot alerts aren't set up on this server.", allowedMentions: { parse: [] } });
    return;
  }
  try {
    const result = await toggleStormAlertRole(interaction.member, config.roleId, "reboot");
    await interaction.editReply({
      content: result === "added"
        ? `🔔 Reboot alerts are **on**. You'll be pinged ${config.leads.join(" and ")} minutes before each server reboot. Press the button again to turn them off.`
        : "🔕 Reboot alerts are **off**. Press the button again any time to turn them back on.",
      allowedMentions: { parse: [] },
    });
  } catch (error: unknown) {
    logger.error("Unable to change the reboot alert role. Check that the bot has Manage Roles and its role is above the alert role.", error);
    await interaction.editReply({ content: "I couldn't change your reboot alerts right now. Please let the staff know.", allowedMentions: { parse: [] } });
  }
}
