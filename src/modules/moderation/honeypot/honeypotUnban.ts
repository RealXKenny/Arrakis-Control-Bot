import { MessageFlags, PermissionFlagsBits, type ButtonInteraction } from "discord.js";
import { createLogger } from "../../../client/logger.js";
import { UNBAN_BUTTON_HOURS, UNBAN_PREFIX } from "./honeypotCopy.js";

const logger = createLogger("HONEYPOT");

/** The Unban button on a honeypot log entry: lifts a honeypot ban for staff who hold Ban Members. */
async function handleHoneypotUnban(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.honeypot;
  const userId = interaction.customId.slice(UNBAN_PREFIX.length);
  if (!service || !interaction.guild || interaction.guildId !== service.config.guildId || interaction.channelId !== service.config.logChannelId
    || interaction.message.author.id !== interaction.client.user?.id || !/^\d{17,20}$/.test(userId)) {
    await interaction.editReply({ content: "This unban button is no longer available here.", allowedMentions: { parse: [] } });
    return;
  }
  // Authorization is checked now, not by who can see the log channel.
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
    await interaction.editReply({ content: "You need the Ban Members permission to unban members.", allowedMentions: { parse: [] } });
    return;
  }
  if (Date.now() - interaction.message.createdTimestamp > UNBAN_BUTTON_HOURS * 3_600_000) {
    await interaction.editReply({ content: "This unban button has expired. Unban them under Server Settings → Bans instead.", allowedMentions: { parse: [] } });
    return;
  }
  try {
    await interaction.guild.bans.remove(userId, `Unbanned by ${interaction.user.username} (${interaction.user.id}) from the honeypot log`);
  } catch (error: unknown) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 10026) {
      await interaction.editReply({ content: `<@${userId}> is not banned.`, allowedMentions: { parse: [] } });
      return;
    }
    logger.error("Honeypot unban failed.", error);
    await interaction.editReply({ content: "I could not unban them. Check that I have the Ban Members permission.", allowedMentions: { parse: [] } });
    return;
  }
  await interaction.editReply({ content: `<@${userId}> is unbanned.`, allowedMentions: { parse: [] } });
  // A public note in the log so other staff see who lifted it.
  await interaction.message.reply({ content: `<@${userId}> was unbanned by <@${interaction.user.id}>.`, allowedMentions: { parse: [] } })
    .catch((error: unknown) => logger.warn(`Unable to note the honeypot unban in the log: ${error instanceof Error ? error.message : String(error)}`));
}

export { handleHoneypotUnban };
