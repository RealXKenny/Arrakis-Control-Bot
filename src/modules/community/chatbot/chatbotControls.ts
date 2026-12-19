import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, type ButtonInteraction, type Message } from "discord.js";

/**
 * The chatbot's **Start fresh** button (#56): `chat:reset:<user id>`. It is added to an answer that continued a
 * conversation, and makes the bot forget that member's earlier messages in that channel (or DM). Only the member the
 * answer was for can press it, because the memory it clears is theirs.
 */
const CHAT_RESET_PREFIX = "chat:reset:";

function chatResetRow(userId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`${CHAT_RESET_PREFIX}${userId}`).setLabel("Start fresh").setStyle(ButtonStyle.Secondary));
}

/** The member a Start fresh button belongs to, or null when the id is not one. */
function chatResetOwner(customId: string): string | null {
  const owner = customId.startsWith(CHAT_RESET_PREFIX) ? customId.slice(CHAT_RESET_PREFIX.length) : "";
  return /^\d{17,20}$/.test(owner) ? owner : null;
}

/**
 * True when a message has no components other than Start fresh buttons. A reply to such a bot message still counts as
 * talking to the chatbot after a restart, like a reply to a plain answer; panels and other cards don't.
 */
function hasOnlyChatResetButtons(message: Pick<Message, "components">): boolean {
  return message.components.every((row) => row.type === ComponentType.ActionRow && row.components.every((part) => part.type === ComponentType.Button && chatResetOwner(part.customId ?? "") !== null));
}

/**
 * `chat:reset:<user id>`: forgets the presser's conversation in this channel or DM and removes the button. Someone else
 * pressing it changes nothing; they are told it isn't theirs.
 */
async function pressChatResetButton(interaction: ButtonInteraction): Promise<void> {
  const owner = chatResetOwner(interaction.customId);
  if (owner !== interaction.user.id) {
    await interaction.reply({ content: "This button is for the member I was answering. Ask me something yourself to start your own conversation.", flags: MessageFlags.Ephemeral });
    return;
  }
  const chatbot = interaction.client.chatbot;
  if (!chatbot) {
    await interaction.reply({ content: "The chatbot is turned off on this server.", flags: MessageFlags.Ephemeral });
    return;
  }
  chatbot.resetConversation(interaction.channelId, owner);
  await interaction.update({ components: [] });
  await interaction.followUp({ content: "Done. I've forgotten our conversation here, so your next question starts fresh.", flags: MessageFlags.Ephemeral });
}

export { CHAT_RESET_PREFIX, chatResetOwner, chatResetRow, hasOnlyChatResetButtons, pressChatResetButton };
