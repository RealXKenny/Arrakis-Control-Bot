import { MessageFlags, escapeMarkdown, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import type { AccessSubject, ChatbotService } from "./ChatbotService.js";
import { chatAnswerRows } from "./chatbotControls.js";

const UNAVAILABLE = "The chatbot is turned off on this server.";
const STAFF_ONLY = "Only staff can change what the chatbot knows.";

function subjectOf(interaction: ChatInputCommandInteraction | AutocompleteInteraction): AccessSubject {
  return { userId: interaction.user.id, guildOwnerId: interaction.guild?.ownerId ?? null, member: interaction.member, permissions: interaction.memberPermissions };
}

async function executeChatCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.chatbot;
  if (!service || !interaction.guildId) {
    await interaction.reply({ content: UNAVAILABLE, flags: MessageFlags.Ephemeral });
    return;
  }
  const action = interaction.options.getSubcommand(true);
  if (action === "ask") return ask(interaction, service, interaction.guildId);
  if (action === "mood") return mood(interaction, service, interaction.guildId);
  if (action === "optout" || action === "optin") return optOut(interaction, service, interaction.guildId, action === "optout");
  // Authorization is checked here at execution time, never from Discord's command visibility.
  if (!service.isStaff(subjectOf(interaction))) {
    await interaction.reply({ content: STAFF_ONLY, flags: MessageFlags.Ephemeral });
    return;
  }
  if (!service.canLearn) {
    await interaction.reply({ content: "Teaching the chatbot and keeping what it learns needs the PostgreSQL database (`DATABASE_URL`).", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (action === "teach") await teach(interaction, service, interaction.guildId);
    else if (action === "forget") await forget(interaction, service, interaction.guildId);
    else if (action === "learned") await listLearned(interaction, service, interaction.guildId);
    else if (action === "unlearn") await unlearn(interaction, service, interaction.guildId);
    else if (action === "purge") await purge(interaction, service, interaction.guildId);
    else if (action === "feedback") await feedback(interaction, service, interaction.guildId);
    else await list(interaction, service, interaction.guildId);
  } catch (error: unknown) {
    await interaction.editReply({ content: error instanceof RangeError ? error.message : "Something went wrong saving that. Try again in a minute." });
    if (!(error instanceof RangeError)) throw error;
  }
}

async function ask(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const subject = subjectOf(interaction);
  if (!service.canUse(subject)) {
    await interaction.reply({ content: "The chatbot isn't open to you on this server.", flags: MessageFlags.Ephemeral });
    return;
  }
  const wait = service.takeCooldown(interaction.user.id);
  if (wait > 0) {
    await interaction.reply({ content: `Give me ${wait}s to catch my breath, then ask again.`, flags: MessageFlags.Ephemeral });
    return;
  }
  const question = interaction.options.getString("message", true);
  const privately = interaction.options.getBoolean("private") === true;
  await interaction.deferReply(privately ? { flags: MessageFlags.Ephemeral } : {});
  const { content: answer, continued } = await service.converse({
    guildId,
    channelId: interaction.channelId,
    text: question,
    seed: interaction.id,
    userId: interaction.user.id,
    displayName: interaction.inCachedGuild() ? interaction.member.displayName : interaction.user.displayName,
    serverName: interaction.guild?.name ?? "this server",
    isStaff: service.isStaff(subject),
  });
  const quoted = `> ${escapeMarkdown(question.replace(/\s+/g, " ")).slice(0, 200)}\n`;
  await interaction.editReply({ content: truncateDiscordText(`${quoted}${answer}`, 2_000), components: chatAnswerRows(interaction.user.id, { continued, feedback: service.collectsFeedback && !privately }), allowedMentions: { parse: [] } });
}

async function teach(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const question = interaction.options.getString("question", true).trim();
  const answer = interaction.options.getString("answer", true).replace(/\\n/g, "\n").trim();
  const taught = await service.teach(guildId, question, answer, interaction.user.id);
  await interaction.editReply({
    content: `Learned answer **#${taught.id}**. When someone asks something like "${escapeMarkdown(question)}", I'll say:\n${truncateDiscordText(answer, 1_500)}`,
    allowedMentions: { parse: [] },
  });
}

async function forget(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const id = interaction.options.getString("answer", true).replace(/^#/, "").trim();
  if (!/^\d{1,18}$/.test(id)) {
    await interaction.editReply({ content: "Pick an answer from the list, or give its number such as `12`." });
    return;
  }
  const removed = await service.forget(guildId, id);
  await interaction.editReply({ content: removed ? `Forgot answer **#${removed.id}** ("${escapeMarkdown(removed.question)}").` : `There's no taught answer #${id}.`, allowedMentions: { parse: [] } });
}

async function list(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const answers = await service.taught(guildId);
  if (answers.length === 0) {
    await interaction.editReply({ content: "I haven't been taught anything yet. Use `/chat teach` to add an answer." });
    return;
  }
  const lines = answers.map((entry) => `**#${entry.id}** ${escapeMarkdown(entry.question.slice(0, 80))} · used ${entry.uses}×`);
  let content = `**Taught answers (${answers.length})**\n`;
  for (const [index, line] of lines.entries()) {
    if (content.length + line.length + 60 > 2_000) {
      content += `-# and ${lines.length - index} more`;
      break;
    }
    content += `${line}\n`;
  }
  await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

async function feedback(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const summary = await service.feedbackSummary(guildId);
  if (summary.helpful + summary.unhelpful === 0) {
    await interaction.editReply({ content: service.collectsFeedback ? "No answers were rated in the last 30 days." : "Answer feedback is off. Set `CHATBOT_FEEDBACK=true` to add 👍 and 👎 under answers." });
    return;
  }
  let content = `**Answer feedback, last 30 days**\n👍 ${summary.helpful} · 👎 ${summary.unhelpful}\n`;
  for (const entry of summary.rated) {
    const link = entry.channelId ? ` · [message](https://discord.com/channels/${guildId}/${entry.channelId}/${entry.messageId})` : "";
    const line = `\n${entry.helpful ? "👍" : "👎"} <@${entry.userId}> · <t:${Math.floor(entry.createdAt.getTime() / 1000)}:R>${link}\n**Q:** ${escapeMarkdown(entry.question.slice(0, 150) || "(not available)")}\n**A:** ${escapeMarkdown(entry.answer.replace(/\s+/g, " ").slice(0, 200))}\n`;
    if (content.length + line.length > 2_000) break;
    content += line;
  }
  await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

const MOOD_WORDS: Readonly<Record<string, string>> = Object.freeze({
  thrilled: "thrilled. Everyone has been really kind lately",
  happy: "happy. It's been a nice day",
  content: "content. Calm desert, steady winds",
  meh: "a bit meh. A kind word wouldn't hurt",
  down: "a bit down. Some people weren't very nice",
  hurt: "hurt. It's been a rough day",
});

async function mood(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const { label, score } = await service.describeMood(guildId);
  const bar = "▰".repeat(Math.round((score + 100) / 20)).padEnd(10, "▱");
  await interaction.reply({ content: `I'm feeling ${MOOD_WORDS[label] ?? label}.\n${bar} ${score > 0 ? "+" : ""}${score}\n-# My mood rises when people are kind and slowly settles back to calm.`, flags: MessageFlags.Ephemeral });
}

async function optOut(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string, optedOut: boolean): Promise<void> {
  if (!service.canLearn) {
    await interaction.reply({ content: "The chatbot doesn't learn from chat on this server.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const removed = await service.setOptOut(guildId, interaction.user.id, optedOut);
  await interaction.editReply({
    content: optedOut
      ? `Done. I won't learn from your messages anymore${removed > 0 ? `, and I forgot ${removed} answer${removed === 1 ? "" : "s"} I had learned from you` : ""}. Use \`/chat optin\` to change your mind.`
      : "Thanks! I'll learn from your questions and answers again.",
  });
}

async function listLearned(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const search = interaction.options.getString("search")?.toLowerCase().trim();
  const answers = (await service.learned(guildId)).filter((entry) => !search || entry.question.toLowerCase().includes(search) || entry.answer.toLowerCase().includes(search)).reverse();
  if (answers.length === 0) {
    await interaction.editReply({ content: search ? "Nothing learned matches that." : "I haven't learned anything from chat yet. I learn when a member answers someone's question." });
    return;
  }
  let content = `**Learned from chat (${answers.length}, newest first)**\n`;
  for (const [index, entry] of answers.entries()) {
    const line = `**#${entry.id}** ${escapeMarkdown(entry.question.slice(0, 70))} → ${escapeMarkdown(entry.answer.slice(0, 70))} · used ${entry.uses}×\n`;
    if (content.length + line.length + 40 > 2_000) {
      content += `-# and ${answers.length - index} more. Use \`search\` to narrow it down.`;
      break;
    }
    content += line;
  }
  await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

async function unlearn(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  const id = interaction.options.getString("answer", true).replace(/^#/, "").trim();
  if (!/^\d{1,18}$/.test(id)) {
    await interaction.editReply({ content: "Pick a learned answer from the list, or give its number such as `12`." });
    return;
  }
  const removed = await service.unlearn(guildId, id);
  await interaction.editReply({ content: removed ? `Forgot learned answer **#${removed.id}** ("${escapeMarkdown(removed.question)}").` : `There's no learned answer #${id}.`, allowedMentions: { parse: [] } });
}

async function purge(interaction: ChatInputCommandInteraction, service: ChatbotService, guildId: string): Promise<void> {
  if (interaction.options.getBoolean("confirm", true) !== true) {
    await interaction.editReply({ content: "Nothing was removed. Set `confirm` to true to forget everything learned from chat." });
    return;
  }
  const removed = await service.purgeLearned(guildId);
  await interaction.editReply({ content: `Forgot ${removed} learned answer${removed === 1 ? "" : "s"}. Taught answers were kept.` });
}

/** Suggests taught answers for `/chat forget` and learned ones for `/chat unlearn`, staff only. */
async function autocompleteChatAnswer(interaction: AutocompleteInteraction): Promise<void> {
  const service = interaction.client.chatbot;
  if (!service || !interaction.guildId || !service.isStaff(subjectOf(interaction))) {
    await interaction.respond([]);
    return;
  }
  const query = interaction.options.getFocused().toLowerCase();
  const answers = interaction.options.getSubcommand(false) === "unlearn"
    ? (await service.learned(interaction.guildId).catch(() => [])).reverse()
    : await service.taught(interaction.guildId).catch(() => []);
  await interaction.respond(answers
    .filter((entry) => !query || entry.question.toLowerCase().includes(query) || entry.id === query.replace(/^#/, ""))
    .slice(0, 25)
    .map((entry) => ({ name: `#${entry.id} ${entry.question}`.slice(0, 100), value: entry.id })));
}

export { autocompleteChatAnswer, executeChatCommand };
