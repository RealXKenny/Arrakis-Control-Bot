import { MessageFlags, type ButtonInteraction } from "discord.js";
import { ReminderLimitError, parseSnoozeId, reminderTextFrom } from "./ReminderService.js";
import { messageText } from "../../../shared/discord/panelMessages.js";

/** Snooze a delivered reminder: sets it again for 10 minutes or 1 hour and removes the buttons from the old message. */
async function handleReminderSnooze(interaction: ButtonInteraction): Promise<void> {
  const target = parseSnoozeId(interaction.customId);
  const service = interaction.client.reminders;
  const guildId = interaction.guildId ?? target?.guildId;
  if (!target || !service || !guildId) {
    await interaction.reply({ content: "This reminder can't be snoozed any more.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  if (interaction.user.id !== target.userId) {
    await interaction.reply({ content: "Only the member this reminder is for can snooze it.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  const text = reminderTextFrom(messageText(interaction.message));
  if (!text || interaction.message.author.id !== interaction.client.user.id) {
    await interaction.reply({ content: "This reminder can't be snoozed any more.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const reminder = await service.create({ guildId, channelId: interaction.channelId, userId: target.userId, text, dueAt: new Date(Date.now() + target.minutes * 60_000), private: !interaction.guildId });
    await interaction.message.edit({ components: [] }).catch(() => undefined);
    const due = Math.floor(reminder.dueAt.getTime() / 1000);
    await interaction.editReply({ content: `💤 Snoozed. I'll remind you again <t:${due}:R> (reminder **#${reminder.id}**).`, allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    if (!(error instanceof ReminderLimitError)) throw error;
    await interaction.editReply({ content: error.message, allowedMentions: { parse: [] } });
  }
}

export { handleReminderSnooze };
