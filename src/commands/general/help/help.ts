import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { HELP_CATEGORIES, SEARCH_MAX, getHelpCategory } from "../../../modules/help/helpCatalog.js";
import { renderHelpBrowser } from "../../../modules/help/helpBrowser.js";
import { createHelpSession } from "../../../modules/help/helpSessions.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const data = new SlashCommandBuilder().setName("help").setDescription("Browse the bot command directory.")
  .addStringOption((option) => option.setName("category").setDescription("Open a specific command category.").addChoices(...HELP_CATEGORIES.map((category) => ({ name: `${category.emoji} ${category.label}`, value: category.id }))))
  .addStringOption((option) => option.setName("search").setDescription("Find commands by name or by what they do.").setMaxLength(SEARCH_MAX));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const requestedCategory = interaction.options.getString("category") ?? "general";
  const categoryId = getHelpCategory(requestedCategory)?.id ?? "general";
  // A search (#147) lists every matching command; the category stays as the place "Clear search" returns to.
  const query = interaction.options.getString("search");
  const session = createHelpSession({ ownerId: interaction.user.id, requestedBy: interaction.user.tag, categoryId, query });
  await interaction.deferReply();
  await renderHelpBrowser(interaction, session);
}

class HelpCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "help", description: "Browse the bot command directory.", preconditions: ["InteractionRateLimit"] });
  }
  public override registerApplicationCommands(registry: Command.Registry): void { registerApplicationCommand(registry, data); }
  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> { return execute(interaction); }
}

export { HelpCommand, data, execute };
