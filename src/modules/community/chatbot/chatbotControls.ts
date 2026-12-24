import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, type ButtonInteraction, type Message } from "discord.js";
import { messageRows, messageText } from "../../../shared/discord/panelMessages.js";

/**
 * The chatbot's **Start fresh** button (#56): `chat:reset:<user id>`. It is added to an answer that continued a
 * conversation, and makes the bot forget that member's earlier messages in that channel (or DM). Only the member the
 * answer was for can press it, because the memory it clears is theirs.
 */
const CHAT_RESET_PREFIX = "chat:reset:";

const CHAT_FEEDBACK_PREFIX = "chat:fb:";

function chatResetButton(userId: string): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`${CHAT_RESET_PREFIX}${userId}`).setLabel("Start fresh").setStyle(ButtonStyle.Secondary);
}

/**
 * The buttons under an answer: **Start fresh** when it continued a conversation, and 👍 / 👎 (#214,
 * `chat:fb:<y|n>:<user id>`) when answer feedback is on. No buttons means no row.
 */
function chatAnswerRows(userId: string, options: { continued: boolean; feedback: boolean }): ActionRowBuilder<ButtonBuilder>[] {
  const buttons = options.continued ? [chatResetButton(userId)] : [];
  if (options.feedback) {
    for (const [value, emoji] of [["y", "👍"], ["n", "👎"]] as const) {
      buttons.push(new ButtonBuilder().setCustomId(`${CHAT_FEEDBACK_PREFIX}${value}:${userId}`).setEmoji(emoji).setStyle(ButtonStyle.Secondary));
    }
  }
  return buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

/** What a feedback button says and whose it is, or null when the id is not one. */
function chatFeedbackChoice(customId: string): { helpful: boolean; userId: string } | null {
  const match = /^chat:fb:([yn]):(\d{17,20})$/.exec(customId);
  return match ? { helpful: match[1] === "y", userId: match[2]! } : null;
}

/** The member a Start fresh button belongs to, or null when the id is not one. */
function chatResetOwner(customId: string): string | null {
  const owner = customId.startsWith(CHAT_RESET_PREFIX) ? customId.slice(CHAT_RESET_PREFIX.length) : "";
  return /^\d{17,20}$/.test(owner) ? owner : null;
}

/**
 * True when a message has no components other than the chatbot's own answer buttons. A reply to such a bot message still counts as
 * talking to the chatbot after a restart, like a reply to a plain answer; panels and other cards don't.
 */
function hasOnlyChatResetButtons(message: Pick<Message, "components">): boolean {
  return messageRows(message).every((row) => row.type === ComponentType.ActionRow && row.components.every((part) => part.type === ComponentType.Button && (chatResetOwner(part.customId ?? "") !== null || chatFeedbackChoice(part.customId ?? "") !== null)));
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
  // Only Start fresh goes; the feedback buttons under the same answer stay usable.
  const rows = (interaction.message ? messageRows(interaction.message) : []).some((row) => row.type === ComponentType.ActionRow && row.components.some((part) => part.type === ComponentType.Button && chatFeedbackChoice(part.customId ?? "")));
  await interaction.update({ components: chatAnswerRows(owner, { continued: false, feedback: Boolean(rows) }) });
  await interaction.followUp({ content: "Done. I've forgotten our conversation here, so your next question starts fresh.", flags: MessageFlags.Ephemeral });
}

/**
 * 👍 / 👎 under an answer: saves the question and answer with the verdict so staff can find weak ones. Nothing is kept
 * until the member presses, and only the member who asked can.
 */
async function pressChatFeedbackButton(interaction: ButtonInteraction): Promise<void> {
  const choice = chatFeedbackChoice(interaction.customId);
  if (!choice || choice.userId !== interaction.user.id) {
    await interaction.reply({ content: "Only the member I was answering can rate this answer.", flags: MessageFlags.Ephemeral });
    return;
  }
  const chatbot = interaction.client.chatbot;
  if (!chatbot?.collectsFeedback) {
    await interaction.reply({ content: "Answer feedback is turned off on this server.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const message = interaction.message;
  // A reply carries its question in the message it answers; /chat ask quotes it on the first line.
  const referenced = message.reference?.messageId ? await message.fetchReference().catch(() => null) : null;
  const quoted = /^> (.*)\n/.exec(messageText(message));
  const question = (referenced ? messageText(referenced) : "") || quoted?.[1] || "";
  const answer = quoted && !referenced ? messageText(message).slice(quoted[0].length) : messageText(message);
  await chatbot.recordFeedback({ messageId: message.id, userId: choice.userId, helpful: choice.helpful, question, answer, channelId: message.channelId });
  await interaction.editReply({ content: "Thanks for the feedback. Staff can see this question and answer to improve me." });
}

export { CHAT_FEEDBACK_PREFIX, CHAT_RESET_PREFIX, chatAnswerRows, chatFeedbackChoice, chatResetOwner, hasOnlyChatResetButtons, pressChatFeedbackButton, pressChatResetButton };
