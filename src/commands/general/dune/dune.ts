import { Command } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { findDuneAwakeningFact, suggestDuneAwakeningFacts } from "../../../modules/community/chatbot/duneAwakeningKnowledge.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Quick Dune: Awakening reference: vehicles, regions, storms, spice, water and more.";

const data = new SlashCommandBuilder()
  .setName("dune")
  .setDescription(DESCRIPTION)
  .addStringOption((option) => option.setName("topic").setDescription("What to look up; start typing to pick a topic.").setRequired(true).setMaxLength(100).setAutocomplete(true))
  .addBooleanOption((option) => option.setName("private").setDescription("Only show the answer to you."));

/**
 * `/dune <topic>`: the bot's built-in Dune: Awakening facts (the ones the chatbot and the in-game AI use), so members
 * get the game's answer instantly. The facts themselves are English, like the chatbot's answers; the frame is translated.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const topic = interaction.options.getString("topic", true);
  const fact = findDuneAwakeningFact(topic);
  const flags = interaction.options.getBoolean("private") ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.IsComponentsV2;
  if (!fact) {
    await interaction.reply({
      components: [createContainer({ title: "## Dune: Awakening", body: "I don't have a quick answer for that yet. Try `/chat ask` for a longer answer.", color: PANEL_COLORS.warning })],
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }
  await interaction.reply({
    components: [createContainer({ title: `## ${fact.title}`, body: `${fact.answer}\n\n-# Dune: Awakening quick reference · Ask \`/chat ask\` for more.` })],
    flags,
    allowedMentions: { parse: [] },
  });
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const typed = String(interaction.options.getFocused() ?? "");
  await interaction.respond(suggestDuneAwakeningFacts(typed).map((fact) => ({ name: fact.title, value: fact.id })));
}

class DuneCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "dune", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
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

export { DuneCommand, autocomplete, data, execute };
