import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { MAX_EVIDENCE } from "../../../infrastructure/database/moderation/ModerationCaseRepository.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { showCases } from "./caseCard.js";

const data = new SlashCommandBuilder()
  .setName("evidence")
  .setDescription("Attach a note or a link to a moderation case.")
  .addIntegerOption((option) => option.setName("number").setDescription("The case number.").setRequired(true).setMinValue(1).setMaxValue(2_147_483_647))
  .addStringOption((option) => option.setName("note").setDescription("A message link, a picture link or what you saw.").setRequired(true).setMaxLength(300));

/** `/moderation evidence` (#167): adds to a case; `/moderation case` shows it. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const cases = interaction.client.moderationCases;
  const show = (text: string, color: number): Promise<void> => showCases(interaction, "## Moderation case", [text], color);
  if (!interaction.inGuild() || !interaction.guildId) return show("This command can only be used inside a server.", PANEL_COLORS.danger);
  if (!cases) return show("Cases need the bot's database (DATABASE_URL).", PANEL_COLORS.danger);
  const number = interaction.options.getInteger("number", true);
  const note = interaction.options.getString("note", true).trim();
  if (!note) return show("Write the note or paste the link to attach.", PANEL_COLORS.danger);
  try {
    const result = await cases.addEvidence(interaction.guildId, number, interaction.user.id, note);
    if (result === "added") return await show(`Added to case #${number}.`, PANEL_COLORS.success);
    await show(result === "missing" ? `Case #${number} does not exist in this server.` : `Case #${number} already holds ${MAX_EVIDENCE} pieces of evidence.`, PANEL_COLORS.danger);
  } catch {
    await show("The evidence could not be saved. Try again in a moment.", PANEL_COLORS.danger);
  }
}

export const groupedAction = { data, execute };
