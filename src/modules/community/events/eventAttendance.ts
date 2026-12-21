import { container } from "@sapphire/framework";
import { ChannelType, MessageFlags, type ChatInputCommandInteraction, type GuildMember, type VoiceBasedChannel } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { EventAttendanceRefusedError, type EventAttendanceResult } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { requestReference } from "../../system/requestReference.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const TITLE = "## Event attendance";
const EVENT_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** The dashboard accepts at most this many people per roll call (100 seats plus 100 on the waiting list). */
const MAX_PRESENT = 200;

const escape = (text: string): string => text.replace(/[*_`~|>\\]/g, "\\$&");
const solari = (value: string): string => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

/** Members in the voice channel who count: people, not bots, and at most the dashboard's limit. */
function presentIn(channel: VoiceBasedChannel): string[] {
  return [...channel.members.values()].filter((member) => !member.user.bot).map((member) => member.id).slice(0, MAX_PRESENT);
}

/** The private answer after a roll call, in English; the bot's interaction localization translates it. */
function formatAttendanceResult(result: EventAttendanceResult, channelName: string): string {
  const { attendance, event } = result;
  const lines = [
    `Roll call for **${escape(event.title)}** in **${escape(channelName)}**: ${attendance.inChannel} in the channel.`,
    `✅ Marked present now: ${attendance.marked}`,
  ];
  if (attendance.alreadyMarked) lines.push(`Already marked: ${attendance.alreadyMarked}`);
  if (attendance.notSignedUp) lines.push(`Not signed up, so not marked: ${attendance.notSignedUp}`);
  if (attendance.full) lines.push("⚠️ The attendance list is full; some members could not be marked.");
  lines.push(`Attended so far: ${attendance.attended} · Paid: ${attendance.paid}`);
  lines.push(event.attendeeSolaris === "0"
    ? "This event has no attendance reward yet. Set Solaris per attendee on the dashboard before paying."
    : `Reward: ${solari(event.attendeeSolaris)} Solaris per attendee. An administrator pays it on the dashboard's Admin → Events page.`);
  if (result.url) lines.push(`-# ${result.url}`);
  return lines.join("\n").slice(0, 3_800);
}

function refusalText(error: EventAttendanceRefusedError): string {
  switch (error.reason) {
    case "not-staff": return "Only dashboard staff (moderator or higher) can record attendance.";
    case "no-event": return "No community event started in the last day. Name the event with the `event` option (its id from the dashboard).";
    case "not-started": return "Attendance opens 30 minutes before the event starts.";
    case "busy": return "The dashboard is busy right now. Try again in a moment.";
    case "unsupported": return "The dashboard does not support attendance yet. Ask staff to update it to 2.0.36 or later.";
    default: return "The dashboard could not record attendance. Try again in a moment.";
  }
}

/**
 * `/server event-attendance`: a voice-channel roll call for a dashboard community event. Staff run it while everyone is
 * in the event voice channel (or name the channel); the bot sends who is in it, the dashboard re-checks the staff
 * member and marks the signed-up members present. Nothing is paid from Discord. The answer is private and has counts only.
 */
async function runEventAttendance(interaction: ChatInputCommandInteraction): Promise<void> {
  const events = interaction.client.dashboardEvents;
  if (!events) {
    await interaction.reply({ ...reply("Event attendance needs the dashboard (`DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  const picked = interaction.options.getChannel("channel", false, [ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
  const member = interaction.inCachedGuild() ? (interaction.member as GuildMember) : null;
  const channel = (picked ?? member?.voice.channel ?? null) as VoiceBasedChannel | null;
  const rawEvent = interaction.options.getString("event")?.trim().toLowerCase() ?? null;
  if (rawEvent !== null && !EVENT_ID.test(rawEvent)) {
    await interaction.reply({ ...reply("That is not an event id. Copy it from the event's link on the dashboard, for example `base-building-competition`.", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  if (!channel) {
    await interaction.reply({ ...reply("Join the event voice channel first, or pick it with the `channel` option.", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const result = await events.recordAttendance({ eventId: rawEvent, staffUserId: interaction.user.id, present: presentIn(channel) });
    await interaction.editReply(reply(formatAttendanceResult(result, channel.name), result.attendance.full ? PANEL_COLORS.warning : PANEL_COLORS.success));
  } catch (error: unknown) {
    if (error instanceof EventAttendanceRefusedError) {
      await interaction.editReply(reply(`${refusalText(error)}${requestReference(error)}`, PANEL_COLORS.warning));
      return;
    }
    // Dev note: the Fremen count heads at the sietch door; we only count them once the dashboard answers.
    scopedLogger(container.logger, "COMMUNITY").warn("Event attendance roll call failed.", error);
    await interaction.editReply(reply(`The dashboard could not record attendance. Try again in a moment.${requestReference(error)}`, PANEL_COLORS.danger));
  }
}

export { formatAttendanceResult, presentIn, refusalText, runEventAttendance };
