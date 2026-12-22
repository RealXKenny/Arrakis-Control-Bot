import { Command } from "@sapphire/framework";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { triviaQuestion } from "../../../modules/community/trivia/trivia.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Test what you know about Dune with one question.";

const data = new SlashCommandBuilder().setName("trivia").setDescription(DESCRIPTION).setContexts(InteractionContextType.Guild);

/** `/trivia` (#207): the question and the result are private, so it never fills a channel. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const trivia = triviaQuestion();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    trivia.choices.map((choice) => new ButtonBuilder().setCustomId(choice.id).setLabel(choice.label).setStyle(ButtonStyle.Secondary)));
  await interaction.reply({ content: `**${trivia.question}**`, components: [row], flags: MessageFlags.Ephemeral });
}

class TriviaCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "trivia", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { TriviaCommand, data, execute };
