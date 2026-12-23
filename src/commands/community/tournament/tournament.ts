import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction, type SlashCommandSubcommandBuilder } from "discord.js";

import { runClubCommand } from "../../../modules/community/clubs/runClubCommand.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Join tournaments and see the brackets.";
const byId = (name: string, description: string, from: string) => (sub: SlashCommandSubcommandBuilder) => sub
  .setName(name)
  .setDescription(description)
  .addStringOption((option) => option.setName("id").setDescription(from).setRequired(true).setMaxLength(8));

const data = new SlashCommandBuilder()
  .setName("tournament")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("list").setDescription("See the tournaments."))
  .addSubcommand(byId("join", "Sign up.", "The ID from the list."))
  .addSubcommand(byId("leave", "Withdraw before it starts.", "The ID from the list."))
  .addSubcommand(byId("bracket", "See entrants or the bracket.", "The ID from the list."))
  .addSubcommand((sub) => sub
    .setName("create")
    .setDescription("Staff: open signups for a tournament.")
    .addStringOption((option) => option.setName("name").setDescription("Its name.").setRequired(true).setMaxLength(60)))
  .addSubcommand(byId("start", "Staff: close signups and draw the bracket.", "The ID from the list."))
  .addSubcommand((sub) => byId("winner", "Staff: record who won a match.", "The ID from the list.")(sub)
    .addStringOption((option) => option.setName("name").setDescription("The winner's name as shown in the bracket.").setRequired(true).setMaxLength(100)));

function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { options } = interaction;
  const action = options.getSubcommand();
  const id = (): string => options.getString("id", true).trim().toLowerCase();
  let input: Record<string, unknown> = { action: "list" };
  if (action === "create") input = { action, name: options.getString("name", true) };
  else if (action === "winner") input = { action, id: id(), name: options.getString("name", true) };
  else if (action !== "list") input = { action, id: id() };
  return runClubCommand(interaction, { tool: "tournaments", input });
}

class TournamentCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "tournament", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { TournamentCommand, data, execute };
