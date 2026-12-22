import { MessageFlags, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { ACTION_LABELS, caseTime, showCases } from "./caseCard.js";

const SHOWN = 15;

const data = new SlashCommandBuilder()
  .setName("cases")
  .setDescription("See a member's moderation cases, newest first.")
  .addUserOption((option) => option.setName("user").setDescription("Member whose cases to show.").setRequired(true));

/** `/moderation cases` (#128): a member's cases, privately for the staff member who asked. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const cases = interaction.client.moderationCases;
  const fail = (text: string): Promise<void> => showCases(interaction, "## Moderation cases", [text], PANEL_COLORS.danger);
  if (!interaction.inGuild() || !interaction.guildId) return fail("This command can only be used inside a server.");
  if (!cases) return fail("Cases need the bot's database (DATABASE_URL).");
  const user = interaction.options.getUser("user", true);
  try {
    const found = await cases.forMember(interaction.guildId, user.id, SHOWN);
    await showCases(interaction, "## Moderation cases", [
      `**Member:** ${escapeMarkdown(user.tag)}`,
      `**Cases:** ${found.total}`,
      "",
      ...(found.cases.length
        ? found.cases.map((entry) => `- #${entry.number} · ${ACTION_LABELS[entry.action]} · ${caseTime(entry)} · <@${entry.moderatorId}> · ${escapeMarkdown(entry.reason.slice(0, 120))}`)
        : ["No cases yet."]),
      ...(found.total > SHOWN ? [`-# Showing the newest ${SHOWN}. Look up an older one with /moderation case.`] : []),
    ]);
  } catch {
    await fail("The cases could not be read. Try again in a moment.");
  }
}

export const groupedAction = { data, execute };
