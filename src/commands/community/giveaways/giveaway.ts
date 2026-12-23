import { Command } from "@sapphire/framework";
import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { GiveawayLimitError, MAX_ACTIVE_PER_GUILD, type GiveawayService } from "../../../modules/community/giveaways/GiveawayService.js";
import { parseGiveawayStart } from "../../../modules/community/giveaways/giveawaySchedule.js";
import { parseReminderDelay } from "../../../modules/community/reminders/reminderTime.js";
import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Run a giveaway: members press Enter and the bot draws the winners.";
const MAX_GIVEAWAY_MS = 60 * 24 * 60 * 60_000;

const data = new SlashCommandBuilder()
  .setName("giveaway")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((command) => command
    .setName("start")
    .setDescription("Start a giveaway in this channel or another one.")
    .addStringOption((option) => option.setName("prize").setDescription("What the winners get.").setRequired(true).setMaxLength(200))
    .addStringOption((option) => option.setName("duration").setDescription("How long it runs, such as 30m, 2h, 1d or 1 week (up to 60 days).").setRequired(true).setMaxLength(40))
    .addIntegerOption((option) => option.setName("winners").setDescription("How many winners to draw (1 to 20).").setMinValue(1).setMaxValue(20))
    .addChannelOption((option) => option.setName("channel").setDescription("Where to post it; this channel when left out.").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addStringOption((option) => option.setName("starts").setDescription("Post it later: 2d, or a date such as 12-18 6pm (Eastern time). Now when left out.").setMaxLength(40))
    .addBooleanOption((option) => option.setName("require_linked").setDescription("Only members who linked their game character can enter."))
    .addIntegerOption((option) => option.setName("min_level").setDescription("Lowest server level (from chatting and voice) that can enter.").setMinValue(1).setMaxValue(500))
    .addRoleOption((option) => option.setName("required_role").setDescription("Only members with this role can enter.")))
  .addSubcommand((command) => command
    .setName("end")
    .setDescription("End a giveaway now and draw its winners, or cancel one that hasn't been posted yet.")
    .addIntegerOption((option) => option.setName("id").setDescription("The giveaway; start typing to pick one.").setRequired(true).setMinValue(1).setAutocomplete(true)))
  .addSubcommand((command) => command
    .setName("reroll")
    .setDescription("Replace one winner of an ended giveaway, or draw one more winner.")
    .addIntegerOption((option) => option.setName("id").setDescription("The giveaway number shown under its post.").setRequired(true).setMinValue(1))
    .addUserOption((option) => option.setName("winner").setDescription("The winner to replace; the other winners keep their win. Leave out to add one more winner.")))
  .addSubcommand((command) => command
    .setName("series")
    .setDescription("Schedule one giveaway a day, such as twelve days of giveaways.")
    .addStringOption((option) => option.setName("prizes").setDescription("One prize per day, separated by semicolons (2 to 12).").setRequired(true).setMaxLength(1500))
    .addStringOption((option) => option.setName("starts").setDescription("First day: a date such as 12-18 6pm (Eastern time).").setRequired(true).setMaxLength(40))
    .addChannelOption((option) => option.setName("channel").setDescription("Where to post them; this channel when left out.").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((command) => command.setName("list").setDescription("See the giveaways that are running."));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.giveaways;
  if (!service || !interaction.guildId) {
    await interaction.reply({ content: "Giveaways need the bot's database, which isn't set up here.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  const member = await resolveActingMember(interaction);
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) && !hasStaffRole(member)) {
    await interaction.reply({ content: "Only staff can run giveaways.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  const guildId = interaction.guildId;
  const subcommand = interaction.options.getSubcommand();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (subcommand === "list") {
    const running = await service.listActive(guildId);
    const lines = running.map((giveaway) => {
      const when = !giveaway.posted && giveaway.startsAt ? `starts <t:${Math.floor(giveaway.startsAt.getTime() / 1000)}:f>, ends` : "ends";
      return `**#${giveaway.id}** ${escapeMarkdown(giveaway.prize)} · <#${giveaway.channelId}> · ${when} <t:${Math.floor(giveaway.endsAt.getTime() / 1000)}:R>`;
    });
    await interaction.editReply({ content: lines.length ? `## Running and scheduled giveaways\n${lines.join("\n")}` : "No giveaways are running or scheduled. Start one with `/giveaway start`.", allowedMentions: { parse: [] } });
    return;
  }

  if (subcommand === "end") {
    const id = interaction.options.getInteger("id", true);
    const ended = await service.endNow(guildId, id);
    const content = !ended ? `There's no running giveaway #${id}. See them with \`/giveaway list\`.` : ended.posted ? `Giveaway #${id} has ended and its winners were drawn.` : `Scheduled giveaway #${id} was cancelled before it was posted.`;
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
    return;
  }

  if (subcommand === "reroll") {
    const id = interaction.options.getInteger("id", true);
    const replace = interaction.options.getUser("winner")?.id;
    const result = await service.reroll(guildId, id, interaction.user.id, replace);
    const content = !result
      ? `Giveaway #${id} hasn't ended, or doesn't exist.`
      : result === "notWinner"
        ? `<@${replace}> didn't win giveaway #${id}. Pick one of its winners, or leave \`winner\` out to draw one more.`
        : result.winner
          ? result.replaced
            ? `Replaced <@${result.replaced}> with <@${result.winner}> as a winner of giveaway #${id}. The other winners keep their win. This reroll is logged.`
            : `Drew a new winner for giveaway #${id}: <@${result.winner}>. This reroll is logged.`
          : `Everyone who entered giveaway #${id} has already won, so there is no one left to draw. This reroll is logged.`;
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
    return;
  }

  if (subcommand === "series") {
    await runSeries(interaction, service, guildId);
    return;
  }

  const duration = parseReminderDelay(interaction.options.getString("duration", true));
  if (duration === null || duration > MAX_GIVEAWAY_MS) {
    await interaction.editReply({ content: "I couldn't read that duration. Try something like `30m`, `2h`, `1d` or `1 week` (up to 60 days).", allowedMentions: { parse: [] } });
    return;
  }
  const prize = interaction.options.getString("prize", true).trim();
  if (!prize) {
    await interaction.editReply({ content: "Tell me what the prize is.", allowedMentions: { parse: [] } });
    return;
  }
  const startsText = interaction.options.getString("starts")?.trim();
  const startsAt = startsText ? parseGiveawayStart(startsText, Date.now()) : null;
  if (startsText && startsAt === null) {
    await interaction.editReply({ content: "I couldn't read that start time. Try a delay such as `2d`, or a date such as `12-18 6pm` or `2026-12-18 18:00` (Eastern time, up to 60 days ahead).", allowedMentions: { parse: [] } });
    return;
  }
  const channelId = interaction.options.getChannel("channel")?.id ?? interaction.channelId;
  try {
    const start = startsAt ?? Date.now();
    const requiredRole = interaction.options.getRole("required_role");
    // @everyone would be no rule at all; refuse it rather than store a rule that changes nothing.
    if (requiredRole && requiredRole.id === guildId) {
      await interaction.editReply({ content: "Pick a role other than @everyone, or leave `required_role` out.", allowedMentions: { parse: [] } });
      return;
    }
    const rules = { requireLinked: interaction.options.getBoolean("require_linked") ?? false, minLevel: interaction.options.getInteger("min_level"), roleId: requiredRole?.id ?? null };
    const giveaway = await service.create({ guildId, channelId, hostId: interaction.user.id, prize, winnerCount: interaction.options.getInteger("winners") ?? 1, endsAt: new Date(start + duration), startsAt: startsAt === null ? null : new Date(startsAt), rules });
    const ends = `<t:${Math.floor(giveaway.endsAt.getTime() / 1000)}:f>`;
    const content = giveaway.posted
      ? `🎉 Giveaway **#${giveaway.id}** is live in <#${channelId}> and ends <t:${Math.floor(giveaway.endsAt.getTime() / 1000)}:R>.`
      : `📅 Giveaway **#${giveaway.id}** is scheduled: it goes up in <#${channelId}> <t:${Math.floor(start / 1000)}:f> and ends ${ends}. Cancel it with \`/giveaway end\`.`;
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    if (error instanceof GiveawayLimitError) {
      await interaction.editReply({ content: error.message, allowedMentions: { parse: [] } });
      return;
    }
    if (error instanceof Error && error.message === "I can't post in that channel.") {
      await interaction.editReply({ content: "I can't post in that channel. Pick one where I can send messages.", allowedMentions: { parse: [] } });
      return;
    }
    throw error;
  }
}

const DAY_MS = 24 * 60 * 60_000;

/** One day-long giveaway per prize, a day apart (b241). Refused whole when they would not all fit. */
async function runSeries(interaction: ChatInputCommandInteraction, service: GiveawayService, guildId: string): Promise<void> {
  const reply = (content: string): Promise<unknown> => interaction.editReply({ content, allowedMentions: { parse: [] } });
  const prizes = interaction.options.getString("prizes", true).split(";").map((prize) => prize.trim().slice(0, 200)).filter(Boolean);
  if (prizes.length < 2 || prizes.length > 12) {
    await reply("Give 2 to 12 prizes, separated by semicolons.");
    return;
  }
  const now = Date.now();
  const first = parseGiveawayStart(interaction.options.getString("starts", true), now);
  if (first === null) {
    await reply("I couldn't read that start time. Try a delay such as `2d`, or a date such as `12-18 6pm` or `2026-12-18 18:00` (Eastern time, up to 60 days ahead).");
    return;
  }
  if ((await service.listActive(guildId)).length + prizes.length > MAX_ACTIVE_PER_GUILD) {
    await reply(`A server can have ${MAX_ACTIVE_PER_GUILD} giveaways running or scheduled. End some first.`);
    return;
  }
  const channelId = interaction.options.getChannel("channel")?.id ?? interaction.channelId;
  try {
    for (const [index, prize] of prizes.entries()) {
      const start = first + index * DAY_MS;
      await service.create({ guildId, channelId, hostId: interaction.user.id, prize, winnerCount: 1, endsAt: new Date(start + DAY_MS), startsAt: new Date(start), rules: { requireLinked: false, minLevel: null, roleId: null } });
    }
  } catch (error: unknown) {
    if (error instanceof GiveawayLimitError) {
      await reply(error.message);
      return;
    }
    if (error instanceof Error && error.message === "I can't post in that channel.") {
      await reply("I can't post in that channel. Pick one where I can send messages.");
      return;
    }
    throw error;
  }
  await reply(`📅 Scheduled **${prizes.length}** daily giveaways in <#${channelId}>, the first <t:${Math.floor(first / 1000)}:f>. See them with \`/giveaway list\`.`);
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const service = interaction.client.giveaways;
  if (!service || !interaction.guildId) {
    await interaction.respond([]);
    return;
  }
  const typed = String(interaction.options.getFocused() ?? "").toLowerCase();
  const running = await service.listActive(interaction.guildId).catch(() => []);
  await interaction.respond(running
    .filter((giveaway) => !typed || String(giveaway.id).startsWith(typed) || giveaway.prize.toLowerCase().includes(typed))
    .slice(0, 25)
    .map((giveaway) => ({ name: `#${giveaway.id} ${giveaway.prize}`.slice(0, 100), value: giveaway.id })));
}

class GiveawayCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "giveaway", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return autocomplete(interaction);
  }
}

export { GiveawayCommand, autocomplete, data, execute };
