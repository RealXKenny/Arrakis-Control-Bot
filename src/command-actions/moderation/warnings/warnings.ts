import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import type { StoredWarning } from "../../../infrastructure/database/moderation/WarningRepository.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Warning history", detail: "Staff view" };
const SHOWN = 15;

const data = new SlashCommandBuilder()
  .setName("warnings")
  .setDescription("See a member's warnings and the points that count right now.")
  .addUserOption((option) => option.setName("user").setDescription("Member whose warnings to show.").setRequired(true));

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/** One history line: id, points, when, who and why; removed warnings are struck through. */
function warningLine(warning: StoredWarning, windowStart: number): string {
  const counting = !warning.removedAt && warning.createdAt.getTime() > windowStart;
  const text = `#${warning.id} · ${warning.points} pt · <t:${seconds(warning.createdAt)}:d> · <@${warning.moderatorId}> · ${escapeMarkdown(warning.reason.slice(0, 120))}`;
  if (warning.removedAt) return `- ~~${text}~~ (removed)`;
  return counting ? `- ${text}` : `- ${text} (expired)`;
}

/** `/moderation warnings` (#53): a member's warning history, privately for the staff member who asked. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.warnings;
  const show = async (lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> => {
    const container = new ContainerBuilder()
      .setAccentColor(accent)
      .addTextDisplayComponents((text) => text.setContent("## Warning history"))
      .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_200)));
    await interaction.editReply({ ...createV2Response([container], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  };
  if (!interaction.inGuild() || !interaction.guildId) { await show(["This command can only be used inside a server."], PANEL_COLORS.danger); return; }
  if (!service) { await show(["Warnings need the bot's database (DATABASE_URL)."], PANEL_COLORS.danger); return; }
  const user = interaction.options.getUser("user", true);
  try {
    const history = await service.history(interaction.guildId, user.id, SHOWN);
    const windowStart = Date.now() - service.windowDays * 86_400_000;
    const lines = [
      `**Member:** ${escapeMarkdown(user.tag)}`,
      `**Points counting now:** ${history.activePoints} (last ${service.windowDays} days)`,
      `**Warnings:** ${history.totalCount}`,
      "",
      ...(history.warnings.length ? history.warnings.map((warning) => warningLine(warning, windowStart)) : ["No warnings yet."]),
      ...(history.totalCount > SHOWN ? [`-# Showing the newest ${SHOWN}. The dashboard member history has all of them.`] : []),
    ];
    await show(lines);
  } catch {
    await show(["The warnings could not be read. Try again in a moment."], PANEL_COLORS.danger);
  }
}

export const groupedAction = { data, execute };
export { warningLine };
