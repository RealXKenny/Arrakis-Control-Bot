import { MessageFlags, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { ACTION_LABELS, caseTime, showCases } from "./caseCard.js";

const data = new SlashCommandBuilder()
  .setName("case")
  .setDescription("Look up a moderation case by its number.")
  .addIntegerOption((option) => option.setName("number").setDescription("The case number.").setRequired(true).setMinValue(1).setMaxValue(2_147_483_647));

/** `/moderation case` (#128): one case, privately for the staff member who asked. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const cases = interaction.client.moderationCases;
  const fail = (text: string): Promise<void> => showCases(interaction, "## Moderation case", [text], PANEL_COLORS.danger);
  if (!interaction.inGuild() || !interaction.guildId) return fail("This command can only be used inside a server.");
  if (!cases) return fail("Cases need the bot's database (DATABASE_URL).");
  const number = interaction.options.getInteger("number", true);
  try {
    const entry = await cases.find(interaction.guildId, number);
    if (!entry) return await fail(`Case #${number} does not exist in this server.`);
    const evidence = await cases.evidence(interaction.guildId, number);
    await showCases(interaction, `## Case #${entry.number}: ${ACTION_LABELS[entry.action]}`, [
      `**Member:** <@${entry.userId}>`,
      `**Staff:** <@${entry.moderatorId}>`,
      `**When:** ${caseTime(entry)}`,
      `**Reason:** ${escapeMarkdown(entry.reason)}`,
      ...(entry.detail ? [`**Details:** ${escapeMarkdown(entry.detail)}`] : []),
      ...(evidence.length ? ["**Evidence:**", ...evidence.map((item) => `- ${escapeMarkdown(item.note)} (<@${item.addedBy}>)`)] : []),
    ]);
  } catch {
    await fail("The case could not be read. Try again in a moment.");
  }
}

export const groupedAction = { data, execute };
