import { easternStamp } from "../../../shared/time/eastern.js";
import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import { ReminderLimitError } from "../../../modules/community/reminders/ReminderService.js";
import { parseReminderDelay } from "../../../modules/community/reminders/reminderTime.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Set yourself a reminder, see your reminders, or cancel one.";

const data = new SlashCommandBuilder()
  .setName("remind")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((command) => command
    .setName("me")
    .setDescription("Get a ping here (or a direct message) after a delay.")
    .addStringOption((option) => option.setName("in").setDescription("When, such as 10m, 2h30m, 1d or 1 week (1 minute to 365 days).").setRequired(true).setMaxLength(40))
    .addStringOption((option) => option.setName("what").setDescription("What to remind you about.").setRequired(true).setMaxLength(500))
    .addBooleanOption((option) => option.setName("private").setDescription("Send it as a direct message instead of in this channel.")))
  .addSubcommand((command) => command.setName("list").setDescription("See the reminders you have waiting."))
  .addSubcommand((command) => command.setName("clear").setDescription("Cancel all of your waiting reminders."))
  .addSubcommand((command) => command
    .setName("cancel")
    .setDescription("Cancel one of your reminders.")
    .addIntegerOption((option) => option.setName("id").setDescription("The reminder to cancel; start typing to pick one.").setRequired(true).setMinValue(1).setAutocomplete(true)));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.reminders;
  if (!service || !interaction.guildId) {
    await interaction.reply({ content: "Reminders need the bot's database, which isn't set up here.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  const guildId = interaction.guildId;
  const userId = interaction.user.id;
  const subcommand = interaction.options.getSubcommand();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (subcommand === "list") {
    const reminders = await service.list(guildId, userId);
    const lines = reminders.map((reminder) => `**#${reminder.id}** <t:${Math.floor(reminder.dueAt.getTime() / 1000)}:R>${reminder.private ? " (DM)" : ""}: ${truncate(reminder.text, 80)}`);
    await interaction.editReply({ content: lines.length ? `## Your reminders\n${lines.join("\n")}` : "You have no reminders waiting. Set one with `/remind me`.", allowedMentions: { parse: [] } });
    return;
  }

  if (subcommand === "clear") {
    const removed = await service.cancelAll(guildId, userId);
    await interaction.editReply({ content: removed ? `Cancelled ${removed} ${removed === 1 ? "reminder" : "reminders"}.` : "You have no reminders waiting.", allowedMentions: { parse: [] } });
    return;
  }

  if (subcommand === "cancel") {
    const id = interaction.options.getInteger("id", true);
    const removed = await service.cancel(guildId, userId, id);
    await interaction.editReply({ content: removed ? `Reminder #${id} is cancelled.` : `You don't have a reminder #${id}. See yours with \`/remind list\`.`, allowedMentions: { parse: [] } });
    return;
  }

  const delay = parseReminderDelay(interaction.options.getString("in", true));
  if (delay === null) {
    await interaction.editReply({ content: "I couldn't read that time. Try something like `10m`, `2h30m`, `1d` or `1 week` (1 minute to 365 days).", allowedMentions: { parse: [] } });
    return;
  }
  const text = interaction.options.getString("what", true).trim();
  if (!text) {
    await interaction.editReply({ content: "Tell me what to remind you about.", allowedMentions: { parse: [] } });
    return;
  }
  const isPrivate = interaction.options.getBoolean("private") ?? false;
  try {
    const reminder = await service.create({ guildId, channelId: interaction.channelId, userId, text, dueAt: new Date(Date.now() + delay), private: isPrivate });
    const due = Math.floor(reminder.dueAt.getTime() / 1000);
    await interaction.editReply({ content: `⏰ Got it. I'll remind you <t:${due}:R> (<t:${due}:f>) ${isPrivate ? "in a direct message" : "in this channel"}. This is reminder **#${reminder.id}**.`, allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    if (error instanceof ReminderLimitError) {
      await interaction.editReply({ content: error.message, allowedMentions: { parse: [] } });
      return;
    }
    throw error;
  }
}

/** Suggests the member's own waiting reminders for `/remind cancel`. */
async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const service = interaction.client.reminders;
  if (!service || !interaction.guildId) {
    await interaction.respond([]);
    return;
  }
  const query = String(interaction.options.getFocused()).toLowerCase().replace(/^#/, "");
  const reminders = await service.list(interaction.guildId, interaction.user.id).catch(() => []);
  await interaction.respond(reminders
    .filter((reminder) => !query || String(reminder.id).startsWith(query) || reminder.text.toLowerCase().includes(query))
    .slice(0, 25)
    .map((reminder) => ({ name: `#${reminder.id} · ${formatDue(reminder.dueAt)} · ${truncate(reminder.text, 60)}`.slice(0, 100), value: reminder.id })));
}

function formatDue(due: Date): string {
  return easternStamp(due.getTime());
}

function truncate(text: string, length: number): string {
  const line = text.replace(/\s+/g, " ");
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

class RemindCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "remind", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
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

export { RemindCommand, autocomplete, data, execute };
