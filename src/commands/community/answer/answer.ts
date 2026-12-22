import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { MAX_ANSWERS } from "../../../infrastructure/database/answers/CannedAnswerRepository.js";
import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Staff: post a saved answer, or manage the saved answers.";

const data = new SlashCommandBuilder()
  .setName("answer")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => sub.setName("send").setDescription("Post a saved answer in this channel.")
    .addStringOption((option) => option.setName("name").setDescription("Which answer; start typing to pick one.").setRequired(true).setMaxLength(50).setAutocomplete(true)))
  .addSubcommand((sub) => sub.setName("save").setDescription("Save a new answer or replace one.")
    .addStringOption((option) => option.setName("name").setDescription("A short name for it.").setRequired(true).setMaxLength(50))
    .addStringOption((option) => option.setName("text").setDescription("The answer. Type \\n for a new line.").setRequired(true).setMaxLength(1800)))
  .addSubcommand((sub) => sub.setName("remove").setDescription("Delete a saved answer.")
    .addStringOption((option) => option.setName("name").setDescription("Which answer; start typing to pick one.").setRequired(true).setMaxLength(50).setAutocomplete(true)))
  .addSubcommand((sub) => sub.setName("list").setDescription("See the names of the saved answers."));

const clean = (name: string): string => name.trim().toLowerCase();

/** `/answer` (#215): replies staff use often. Only "send" is visible to everyone; nothing in it can ping. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const private_ = async (content: string): Promise<void> => { await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }); };
  if (!hasStaffRole(await resolveActingMember(interaction))) return private_("You need a configured staff role to use this command.");
  const answers = interaction.client.cannedAnswers;
  if (!answers || !interaction.guildId) return private_("Saved answers need the bot's database (DATABASE_URL).");
  const guildId = interaction.guildId;
  const sub = interaction.options.getSubcommand(true);
  if (sub === "list") {
    const names = await answers.names(guildId);
    return private_(names.length ? `Saved answers: ${names.join(", ")}`.slice(0, 1900) : "No answers are saved yet. Add one with /answer save.");
  }
  const name = clean(interaction.options.getString("name", true));
  if (!name) return private_("Give the answer a name.");
  if (sub === "send") {
    const body = await answers.get(guildId, name);
    if (body === null) return private_("There is no saved answer with that name. /answer list shows them.");
    await interaction.reply({ content: body, allowedMentions: { parse: [] } });
    return;
  }
  if (sub === "remove") return private_(await answers.remove(guildId, name) ? "Answer deleted." : "There is no saved answer with that name. /answer list shows them.");
  const body = interaction.options.getString("text", true).replaceAll("\\n", "\n").trim();
  if (!body) return private_("Write the answer's text.");
  return private_(await answers.save(guildId, name, body, interaction.user.id) === "saved" ? "Answer saved." : `This server already has ${MAX_ANSWERS} saved answers. Remove one first.`);
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const answers = interaction.client.cannedAnswers;
  if (!answers || !interaction.guildId || !interaction.inCachedGuild() || !hasStaffRole(interaction.member)) return interaction.respond([]);
  const typed = clean(interaction.options.getFocused());
  const names = (await answers.names(interaction.guildId)).filter((name) => name.includes(typed)).slice(0, 25);
  await interaction.respond(names.map((name) => ({ name, value: name })));
}

class AnswerCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "answer", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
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

export { AnswerCommand, data, execute };
