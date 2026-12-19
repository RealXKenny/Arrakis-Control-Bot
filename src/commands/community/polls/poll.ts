import { Command } from "@sapphire/framework";
import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { MAX_POLL_OPTIONS, MAX_QUESTION_LENGTH, PollLimitError, bar, leaders, parsePollOptions } from "../../../modules/community/polls/PollService.js";
import { parseReminderDelay } from "../../../modules/community/reminders/reminderTime.js";
import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Run a community poll: members vote once, and results show in Discord and on the dashboard.";
const MAX_POLL_MS = 30 * 24 * 60 * 60_000;

const data = new SlashCommandBuilder()
  .setName("poll")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((command) => command
    .setName("create")
    .setDescription("Start a poll in this channel or another one.")
    .addStringOption((option) => option.setName("question").setDescription("What members vote on.").setRequired(true).setMaxLength(MAX_QUESTION_LENGTH))
    .addStringOption((option) => option.setName("answers").setDescription("2 to 10 answers separated by ; such as Friday; Saturday; Sunday").setRequired(true).setMaxLength(1_000))
    .addStringOption((option) => option.setName("duration").setDescription("How long it runs, such as 30m, 2h, 1d or 1 week (up to 30 days).").setRequired(true).setMaxLength(40))
    .addRoleOption((option) => option.setName("role").setDescription("Only members with this role can vote."))
    .addChannelOption((option) => option.setName("channel").setDescription("Where to post it; this channel when left out.").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((command) => command
    .setName("end")
    .setDescription("Close a poll now and post its result.")
    .addIntegerOption((option) => option.setName("id").setDescription("The poll number shown under its post.").setRequired(true).setMinValue(1)))
  .addSubcommand((command) => command
    .setName("results")
    .setDescription("See a poll's votes so far, privately.")
    .addIntegerOption((option) => option.setName("id").setDescription("The poll number shown under its post.").setRequired(true).setMinValue(1)))
  .addSubcommand((command) => command.setName("list").setDescription("See the polls that are running."));

const reply = (content: string) => ({ content, allowedMentions: { parse: [] } });

/**
 * `/poll` (#104): staff start, close and list community polls; results are private for staff while running, and the
 * post itself shows live tallies to everyone. Members vote with the buttons under the post (`poll-vote-button.ts`).
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.polls;
  if (!service || !interaction.guildId) {
    await interaction.reply({ ...reply("Polls need the bot's database, which isn't set up here."), flags: MessageFlags.Ephemeral });
    return;
  }
  const member = await resolveActingMember(interaction);
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) && !hasStaffRole(member)) {
    await interaction.reply({ ...reply("Only staff can run polls."), flags: MessageFlags.Ephemeral });
    return;
  }
  const guildId = interaction.guildId;
  const subcommand = interaction.options.getSubcommand();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (subcommand === "list") {
    const running = await service.listActive(guildId);
    const lines = running.map((poll) => `**#${poll.id}** ${escapeMarkdown(poll.question)} · <#${poll.channelId}> · closes <t:${Math.floor(poll.endsAt.getTime() / 1000)}:R>`);
    await interaction.editReply(reply(lines.length ? `## Running polls\n${lines.join("\n")}` : "No polls are running. Start one with `/poll create`."));
    return;
  }

  if (subcommand === "end") {
    const id = interaction.options.getInteger("id", true);
    const ended = await service.endNow(guildId, id);
    await interaction.editReply(reply(ended ? `Poll #${id} is closed and its result was posted.` : `There's no running poll #${id}. See them with \`/poll list\`.`));
    return;
  }

  if (subcommand === "results") {
    const id = interaction.options.getInteger("id", true);
    const found = await service.results(guildId, id);
    if (!found) {
      await interaction.editReply(reply(`There's no poll #${id}.`));
      return;
    }
    const total = found.tally.reduce((sum, votes) => sum + votes, 0);
    const top = found.poll.ended ? leaders(found.tally) : [];
    const lines = found.poll.options.map((option, index) => {
      const votes = found.tally[index] ?? 0;
      return `${top.includes(index) ? "🏆 " : ""}**${escapeMarkdown(option)}**: ${bar(total ? votes / total : 0)} ${votes.toLocaleString("en-US")}`;
    });
    await interaction.editReply(reply([`## Poll #${id}`, `### ${escapeMarkdown(found.poll.question)}`, ...lines, `**Votes:** ${total.toLocaleString("en-US")}`].join("\n")));
    return;
  }

  const question = interaction.options.getString("question", true).trim().replace(/\s+/g, " ");
  const options = parsePollOptions(interaction.options.getString("answers", true));
  if (!question || !options) {
    await interaction.editReply(reply(`Give a question and 2 to ${MAX_POLL_OPTIONS} different answers separated by \`;\`, each up to 80 characters, such as \`Friday; Saturday; Sunday\`.`));
    return;
  }
  const duration = parseReminderDelay(interaction.options.getString("duration", true));
  if (duration === null || duration > MAX_POLL_MS) {
    await interaction.editReply(reply("I couldn't read that duration. Try something like `30m`, `2h`, `1d` or `1 week` (up to 30 days)."));
    return;
  }
  const role = interaction.options.getRole("role");
  // @everyone would be no limit at all; refuse it rather than store a rule that changes nothing.
  if (role && role.id === guildId) {
    await interaction.editReply(reply("Pick a role other than @everyone, or leave `role` out."));
    return;
  }
  const channelId = interaction.options.getChannel("channel")?.id ?? interaction.channelId;
  try {
    const poll = await service.create({ guildId, channelId, hostId: interaction.user.id, question, options, roleId: role?.id ?? null, endsAt: new Date(Date.now() + duration) });
    await interaction.editReply(reply(`📊 Poll **#${poll.id}** is live in <#${channelId}> and closes <t:${Math.floor(poll.endsAt.getTime() / 1000)}:R>.`));
  } catch (error: unknown) {
    const message = error instanceof PollLimitError ? error.message : "I couldn't post the poll there. Check that I can send messages in that channel.";
    await interaction.editReply(reply(message));
  }
}

class PollCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "poll", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { PollCommand, data, execute };
