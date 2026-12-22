import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import type { CaseAction } from "../../../infrastructure/database/moderation/ModerationCaseRepository.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { easternDayAndHour, easternMidnight } from "../../../shared/time/eastern.js";
import { ACTION_LABELS, showCases } from "./caseCard.js";

const data = new SlashCommandBuilder()
  .setName("report")
  .setDescription("Count a year's moderation cases by kind.")
  .addIntegerOption((option) => option.setName("year").setDescription("The year; this year when left out.").setMinValue(2025).setMaxValue(2100));

/** `/moderation report` (#243): a year's case totals. The year runs midnight to midnight in New York. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const cases = interaction.client.moderationCases;
  const show = (title: string, lines: string[], color?: number): Promise<void> => showCases(interaction, title, lines, color);
  if (!interaction.inGuild() || !interaction.guildId) return show("## Moderation report", ["This command can only be used inside a server."], PANEL_COLORS.danger);
  if (!cases) return show("## Moderation report", ["Cases need the bot's database (DATABASE_URL)."], PANEL_COLORS.danger);
  const year = interaction.options.getInteger("year") ?? Number(easternDayAndHour(Date.now()).day.slice(0, 4));
  try {
    const totals = await cases.totals(interaction.guildId, new Date(easternMidnight(year, 1, 1)), new Date(easternMidnight(year + 1, 1, 1)));
    const kinds = (Object.keys(ACTION_LABELS) as CaseAction[]).filter((action) => totals[action]);
    const total = kinds.reduce((sum, action) => sum + totals[action]!, 0);
    await show(`## Moderation report ${year}`, total
      ? [...kinds.map((action) => `**${ACTION_LABELS[action]}:** ${totals[action]}`), "", `**Total cases:** ${total}`]
      : ["No moderation cases were recorded that year."]);
  } catch {
    await show("## Moderation report", ["The report could not be read. Try again in a moment."], PANEL_COLORS.danger);
  }
}

export const groupedAction = { data, execute };
