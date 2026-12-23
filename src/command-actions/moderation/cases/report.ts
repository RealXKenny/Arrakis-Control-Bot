import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import type { CaseAction } from "../../../infrastructure/database/moderation/ModerationCaseRepository.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { easternDayAndHour, easternMidnight } from "../../../shared/time/eastern.js";
import { ACTION_LABELS, showCases } from "./caseCard.js";

const data = new SlashCommandBuilder()
  .setName("report")
  .setDescription("Summarize moderation cases by kind and moderator.")
  .addIntegerOption((option) => option.setName("year").setDescription("The year; this year when left out.").setMinValue(2025).setMaxValue(2100))
  .addStringOption((option) => option.setName("period").setDescription("A recent stretch instead of a year.").addChoices({ name: "Last 7 days", value: "7" }, { name: "Last 30 days", value: "30" }));

/**
 * `/moderation report` (#243, #332): case totals by kind and moderator, for a year (midnight to midnight in New York)
 * or the last 7 or 30 days.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const cases = interaction.client.moderationCases;
  const show = (title: string, lines: string[], color?: number): Promise<void> => showCases(interaction, title, lines, color);
  if (!interaction.inGuild() || !interaction.guildId) return show("## Moderation report", ["This command can only be used inside a server."], PANEL_COLORS.danger);
  if (!cases) return show("## Moderation report", ["Cases need the bot's database (DATABASE_URL)."], PANEL_COLORS.danger);
  const year = interaction.options.getInteger("year") ?? Number(easternDayAndHour(Date.now()).day.slice(0, 4));
  const days = Number(interaction.options.getString("period") ?? 0);
  const now = Date.now();
  const from = new Date(days ? now - days * 86_400_000 : easternMidnight(year, 1, 1));
  const to = new Date(days ? now : easternMidnight(year + 1, 1, 1));
  const title = days ? `## Moderation report: last ${days} days` : `## Moderation report ${year}`;
  try {
    const [totals, moderators] = await Promise.all([cases.totals(interaction.guildId, from, to), cases.byModerator(interaction.guildId, from, to)]);
    const kinds = (Object.keys(ACTION_LABELS) as CaseAction[]).filter((action) => totals[action]);
    const total = kinds.reduce((sum, action) => sum + totals[action]!, 0);
    await show(title, total
      ? [...kinds.map((action) => `**${ACTION_LABELS[action]}:** ${totals[action]}`), "", `**Total cases:** ${total}`, "", "**By moderator**", ...moderators.map((row) => `<@${row.moderatorId}>: ${row.count}`)]
      : [days ? "No moderation cases were recorded in that time." : "No moderation cases were recorded that year."]);
  } catch {
    await show("## Moderation report", ["The report could not be read. Try again in a moment."], PANEL_COLORS.danger);
  }
}

export const groupedAction = { data, execute };
