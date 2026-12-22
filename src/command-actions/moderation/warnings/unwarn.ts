import { MessageFlags, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { caseLine } from "../../../modules/moderation/cases/recordCase.js";

const data = new SlashCommandBuilder()
  .setName("unwarn")
  .setDescription("Remove a warning so its points stop counting.")
  .addIntegerOption((option) => option.setName("warning").setDescription("The warning number from /moderation warnings.").setRequired(true).setMinValue(1));

/**
 * `/moderation unwarn` (#53): marks a warning removed so its points stop counting. The row stays for the record, and a
 * timeout it caused stays too: staff lift that with Discord's own menu.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.warnings;
  const reply = (content: string): Promise<unknown> => interaction.editReply({ content, allowedMentions: { parse: [] } });
  if (!interaction.inGuild() || !interaction.guild) { await reply("This command can only be used inside a server."); return; }
  if (!service) { await reply("Warnings need the bot's database (DATABASE_URL)."); return; }
  const moderator = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  if (!moderator) { await reply("You need a configured staff role to use this command."); return; }
  const id = interaction.options.getInteger("warning", true);
  try {
    const removed = await service.remove(interaction.guild.id, id, moderator, interaction.id, null);
    if (!removed) { await reply(`Warning #${id} does not exist in this server or was already removed.`); return; }
    const filed = await caseLine(interaction.client, {
      guildId: interaction.guild.id, action: "unwarn", userId: removed.userId, moderatorId: interaction.user.id,
      reason: removed.reason, detail: `Warning #${removed.id} removed`,
    });
    await reply(`${filed ? `${filed}. ` : ""}Removed warning #${removed.id} (${removed.points} point${removed.points === 1 ? "" : "s"}, given to <@${removed.userId}>): ${escapeMarkdown(removed.reason.slice(0, 200))}`);
  } catch {
    await reply("The warning could not be removed. Try again in a moment.");
  }
}

export const groupedAction = { data, execute };
