import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';

import { runClubCommand } from "../../../modules/community/clubs/runClubCommand.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";
import { byId } from "../../../shared/commands/byId.js";

const DESCRIPTION = "See shared gear, skill and vehicle builds.";

const data = new SlashCommandBuilder()
  .setName("build")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("list").setDescription("See the shared builds."))
  .addSubcommand(byId("show", "Show one build.", "The ID from the list."));

function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { options } = interaction;
  const action = options.getSubcommand();
  const id = (): string => options.getString("id", true).trim().toLowerCase();
  return runClubCommand(interaction, { tool: "builds", input: action === "show" ? { action, id: id() } : { action: "list" } });
}

class BuildCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "build", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { BuildCommand, data, execute };
