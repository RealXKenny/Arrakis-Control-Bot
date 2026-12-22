import { ChannelType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { SlowmodeScheduleLimitError } from "../../../modules/moderation/slowmode-schedule/SlowmodeScheduleService.js";
import { formatClock, formatDays, normalizeTimeZone, parseClock, parseDays } from "../../../modules/moderation/slowmode-schedule/slowmodeSchedulePolicy.js";
import type { SlowmodeSchedule } from "../../../infrastructure/database/moderation/SlowmodeScheduleRepository.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Scheduled slow mode", detail: "Staff action" };
const SECONDS_CHOICES = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600] as const;
const ACTIONS = ["add", "list", "remove"] as const;

const label = (seconds: number) => (seconds < 60 ? `${seconds} seconds` : seconds < 3600 ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}` : `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`);

const data = new SlashCommandBuilder()
  .setName("slowmode-schedule")
  .setDescription("Turn slow mode on in a channel at set times, and off again at the end time.")
  .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
    { name: "Add a schedule", value: "add" },
    { name: "List schedules", value: "list" },
    { name: "Remove a schedule", value: "remove" },
  ))
  .addChannelOption((option) => option.setName("channel").setDescription("Channel to slow down (add).").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum))
  .addIntegerOption((option) => option.setName("seconds").setDescription("Slow mode delay while the schedule runs (add).").addChoices(...SECONDS_CHOICES.map((seconds) => ({ name: label(seconds), value: seconds }))))
  .addStringOption((option) => option.setName("start").setDescription("Start time, 24-hour HH:MM such as 19:00 (add).").setMaxLength(5))
  .addStringOption((option) => option.setName("end").setDescription("End time, 24-hour HH:MM; earlier than start runs past midnight (add).").setMaxLength(5))
  .addStringOption((option) => option.setName("days").setDescription("daily, weekdays, weekends or days such as fri,sat (add; default daily).").setMaxLength(40))
  .addStringOption((option) => option.setName("time-zone").setDescription("Time zone such as Europe/Berlin (add; default SLOWMODE_SCHEDULE_TIME_ZONE or UTC).").setMaxLength(64))
  .addIntegerOption((option) => option.setName("id").setDescription("Schedule number from the list (remove).").setMinValue(1));

function card(title: string, lines: readonly string[], accent: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_000)));
}

async function show(interaction: ChatInputCommandInteraction, title: string, lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> {
  await interaction.editReply({ ...createV2Response([card(title, lines, accent)], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/** One schedule as a line: number, channel, delay, days, times and zone, and whether it runs now. */
function describeSchedule(schedule: SlowmodeSchedule): string {
  const window = schedule.startMinute === schedule.endMinute ? "all day" : `${formatClock(schedule.startMinute)}–${formatClock(schedule.endMinute)}`;
  return `**#${schedule.id}** <#${schedule.channelId}>: ${label(schedule.seconds)}, ${formatDays(schedule.days)}, ${window} (${schedule.timeZone})${schedule.applied ? " · **running now**" : ""}`;
}

function defaultTimeZone(): string {
  return normalizeTimeZone(process.env.SLOWMODE_SCHEDULE_TIME_ZONE?.trim() || "America/New_York") ?? "America/New_York";
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.slowmodeSchedules;
  if (!interaction.inGuild() || !interaction.guildId) {
    await show(interaction, "## Scheduled slow mode", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  if (!service) {
    await show(interaction, "## Scheduled slow mode", ["Scheduled slow mode needs the bot's database, which isn't set up."], PANEL_COLORS.danger);
    return;
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageChannels)) {
    await show(interaction, "## 🔒 Permission denied", ["You need the Manage Channels permission to manage slow mode schedules."], PANEL_COLORS.danger);
    return;
  }
  const action = interaction.options.getString("action", true) as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) {
    await show(interaction, "## Scheduled slow mode", ["Unknown action. Refresh Discord's command list and try again."], PANEL_COLORS.danger);
    return;
  }

  if (action === "list") {
    const schedules = await service.list(interaction.guildId);
    await show(interaction, "## 🐢 Scheduled slow mode", schedules.length ? schedules.map(describeSchedule) : ["No schedules yet. Add one with `action:Add a schedule`."]);
    return;
  }

  if (action === "remove") {
    const id = interaction.options.getInteger("id");
    if (!id) {
      await show(interaction, "## Scheduled slow mode", ["Give the schedule's `id` from the list."], PANEL_COLORS.danger);
      return;
    }
    const removed = await service.remove(interaction.guildId, id);
    await show(interaction, "## 🐢 Scheduled slow mode", removed
      ? [`Removed ${describeSchedule({ ...removed, applied: false })}.`, ...(removed.applied ? ["It was running, so the channel's earlier slow mode was put back (unless staff changed it meanwhile)."] : [])]
      : [`This server has no schedule #${id}.`], removed ? PANEL_COLORS.accent : PANEL_COLORS.danger);
    return;
  }

  const channel = interaction.options.getChannel("channel");
  const seconds = interaction.options.getInteger("seconds");
  const start = parseClock(interaction.options.getString("start") ?? "");
  const end = parseClock(interaction.options.getString("end") ?? "");
  const daysText = interaction.options.getString("days");
  const days = daysText ? parseDays(daysText) : 0b1111111;
  const zoneText = interaction.options.getString("time-zone");
  const timeZone = zoneText ? normalizeTimeZone(zoneText) : defaultTimeZone();
  const problems = [
    ...(channel ? [] : ["Pick a `channel`."]),
    ...(seconds ? [] : ["Pick the slow mode `seconds`."]),
    ...(start === null ? ["Give a `start` time as HH:MM, such as 19:00."] : []),
    ...(end === null ? ["Give an `end` time as HH:MM, such as 23:30."] : []),
    ...(days === null ? ["`days` must be daily, weekdays, weekends or day names such as fri,sat."] : []),
    ...(timeZone === null ? ["`time-zone` must be a time zone name such as Europe/Berlin or America/New_York."] : []),
  ];
  if (problems.length || !channel || !seconds || start === null || end === null || days === null || timeZone === null) {
    await show(interaction, "## Scheduled slow mode", problems, PANEL_COLORS.danger);
    return;
  }
  try {
    const saved = await service.add({ guildId: interaction.guildId, channelId: channel.id, seconds, days, startMinute: start, endMinute: end, timeZone, createdBy: interaction.user.id });
    await show(interaction, "## 🐢 Scheduled slow mode", [
      `Added ${describeSchedule(saved)}.`,
      "Slow mode turns on at the start time and back to the channel's earlier setting at the end time. If the channel is already as slow or slower, or staff change slow mode during the window, their setting is kept.",
    ]);
  } catch (error: unknown) {
    if (error instanceof SlowmodeScheduleLimitError) {
      await show(interaction, "## Scheduled slow mode", [error.message], PANEL_COLORS.danger);
      return;
    }
    throw error;
  }
}

export const groupedAction = { data, execute };
export { describeSchedule };
