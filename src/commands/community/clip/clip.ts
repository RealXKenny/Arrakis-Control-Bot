import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction, type SlashCommandSubcommandBuilder } from "discord.js";

import { runClubCommand } from "../../../modules/community/clubs/runClubCommand.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Share gameplay clips and vote for them.";
const byId = (name: string, description: string, from: string) => (sub: SlashCommandSubcommandBuilder) => sub
  .setName(name)
  .setDescription(description)
  .addStringOption((option) => option.setName("id").setDescription(from).setRequired(true).setMaxLength(8));

const data = new SlashCommandBuilder()
  .setName("clip")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("top").setDescription("See the top clips."))
  .addSubcommand((sub) => sub
    .setName("submit")
    .setDescription("Share a clip.")
    .addStringOption((option) => option.setName("title").setDescription("What happens in it.").setRequired(true).setMaxLength(80))
    .addStringOption((option) => option.setName("url").setDescription("A YouTube, Twitch, Medal or Streamable link.").setRequired(true).setMaxLength(300)))
  .addSubcommand(byId("vote", "Vote for a clip, or take your vote back.", "The ID from the list."));

function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { options } = interaction;
  const action = options.getSubcommand();
  const id = (): string => options.getString("id", true).trim().toLowerCase();
  let input: Record<string, unknown> = { action: "top" };
  if (action === "submit") input = { action, title: options.getString("title", true), url: options.getString("url", true) };
  else if (action === "vote") input = { action, id: id() };
  return runClubCommand(interaction, { tool: "clips", input });
}

class ClipCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "clip", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { ClipCommand, data, execute };
