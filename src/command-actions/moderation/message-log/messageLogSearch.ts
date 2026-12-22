import { ChannelType, ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import type { MessageLogFilter } from "../../../infrastructure/database/messages/MessageLogRepository.js";
import { PAGE_SIZE, formatEntry, parseDay } from "../../../modules/moderation/message-log/messageLog.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Message log", detail: "Staff view" };
const KINDS = ["both", "deleted", "edited"] as const;

const data = new SlashCommandBuilder()
  .setName("message-log")
  .setDescription("Search deleted and edited messages by member, channel and date.")
  .addStringOption((option) => option.setName("kind").setDescription("Deleted, edited or both (default both).").addChoices(
    { name: "Deleted and edited", value: "both" },
    { name: "Deleted only", value: "deleted" },
    { name: "Edited only", value: "edited" },
  ))
  .addUserOption((option) => option.setName("member").setDescription("Only this member's messages."))
  .addChannelOption((option) => option.setName("channel").setDescription("Only this channel or thread.").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread))
  .addStringOption((option) => option.setName("from").setDescription("First day, YYYY-MM-DD, New York time.").setMinLength(10).setMaxLength(10))
  .addStringOption((option) => option.setName("to").setDescription("Last day, YYYY-MM-DD, New York time (included).").setMinLength(10).setMaxLength(10))
  .addIntegerOption((option) => option.setName("page").setDescription("Page of results (default 1).").setMinValue(1).setMaxValue(200));

function card(title: string, lines: readonly string[], accent: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_500)));
}

async function show(interaction: ChatInputCommandInteraction, title: string, lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> {
  await interaction.editReply({ ...createV2Response([card(title, lines, accent)], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/** The archive's retention in days from `MESSAGE_ARCHIVE_RETENTION_DAYS`, or 0 when messages are kept until removed. */
function retentionDays(): number {
  const days = Number(process.env.MESSAGE_ARCHIVE_RETENTION_DAYS ?? 0);
  return Number.isInteger(days) && days > 0 ? days : 0;
}

/**
 * `/moderation message-log` (#106): staff search the message archive for deleted and edited messages. Only members
 * with a configured staff role can run it (the command's Staff access), and the reply is private, because it shows
 * text members removed. Text is shortened and made safe: mentions in it never ping and Markdown never renders.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const search = interaction.client.messageLog;
  if (!interaction.inGuild() || !interaction.guildId) {
    await show(interaction, "## Message log", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  if (!search) {
    await show(interaction, "## Message log", ["The message log needs the bot's database, which isn't set up."], PANEL_COLORS.danger);
    return;
  }
  const kind = (interaction.options.getString("kind") ?? "both") as (typeof KINDS)[number];
  const fromText = interaction.options.getString("from");
  const toText = interaction.options.getString("to");
  const from = fromText ? parseDay(fromText) : null;
  const toDay = toText ? parseDay(toText) : null;
  if (!KINDS.includes(kind) || (fromText && !from) || (toText && !toDay)) {
    await show(interaction, "## Message log", ["Dates must be real days written as YYYY-MM-DD, such as 2027-04-01."], PANEL_COLORS.danger);
    return;
  }
  // The last day is included: up to the next New York midnight, 23 to 25 hours later.
  const to = toDay ? new Date(parseDay(new Date(toDay.getTime() + 36 * 3_600_000).toISOString().slice(0, 10))!) : null;
  if (from && to && from >= to) {
    await show(interaction, "## Message log", ["The first day must not be after the last day."], PANEL_COLORS.danger);
    return;
  }
  const page = interaction.options.getInteger("page") ?? 1;
  const member = interaction.options.getUser("member");
  const channel = interaction.options.getChannel("channel");
  const filter: MessageLogFilter = {
    guildId: interaction.guildId,
    kind,
    authorId: member?.id ?? null,
    channelId: channel?.id ?? null,
    from,
    to,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  };
  const { entries, more } = await search.search(filter);
  const keep = retentionDays();
  const footer = [
    `-# Page ${page}${more ? ` · more with \`page:${page + 1}\`` : ""} · times in your time zone, dates searched in New York time.`,
    `-# ${keep ? `Messages are kept for ${keep} days (MESSAGE_ARCHIVE_RETENTION_DAYS).` : "Messages are kept until MESSAGE_ARCHIVE_RETENTION_DAYS is set."} Bot and game chat messages are not listed.`,
  ];
  if (!entries.length) {
    await show(interaction, "## 🗂️ Message log", [page > 1 ? "No more results." : "No deleted or edited messages match.", "", ...footer]);
    return;
  }
  await show(interaction, "## 🗂️ Message log", [...entries.flatMap((entry) => [...formatEntry(entry, interaction.guildId!), ""]), ...footer]);
}

export const groupedAction = { data, execute };
