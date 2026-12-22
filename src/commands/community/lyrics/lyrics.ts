import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Read the lyrics of the song playing now.";

const data = new SlashCommandBuilder()
  .setName("lyrics")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild);

/** `/lyrics` (#186): the music panel's lyrics, privately, without finding the panel first. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const music = interaction.client.music;
  if (!music) {
    await interaction.editReply({ content: "Music is not set up on this server.", allowedMentions: { parse: [] } });
    return;
  }
  await interaction.editReply(await music.lyricsMessage());
}

class LyricsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "lyrics", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { LyricsCommand, data, execute };
