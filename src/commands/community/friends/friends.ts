import { Command } from "@sapphire/framework";
import { SlashCommandBuilder } from "discord.js";

import { friendsAutocomplete, runFriendsCommand } from "../../../modules/players/friends/friendActions.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Follow friends and get a DM when they log into the game.";

export const data = new SlashCommandBuilder()
  .setName("friends")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub
    .setName("add")
    .setDescription("Follow a player and get a DM when they log in (up to 20).")
    .addStringOption((option) => option.setName("player").setDescription("Start typing to pick a character.").setRequired(true).setMaxLength(100).setAutocomplete(true)))
  .addSubcommand((sub) => sub
    .setName("remove")
    .setDescription("Stop following a player.")
    .addStringOption((option) => option.setName("player").setDescription("Start typing to pick one of the players you follow.").setRequired(true).setMaxLength(100).setAutocomplete(true)))
  .addSubcommand((sub) => sub.setName("list").setDescription("Show the players you follow."))
  .addSubcommand((sub) => sub.setName("online").setDescription("See which of the players you follow are in game now."))
  .addSubcommand((sub) => sub
    .setName("alerts")
    .setDescription("Pause or resume all friend alerts without unfollowing anyone.")
    .addStringOption((option) => option.setName("state").setDescription("On or off.").setRequired(true).addChoices({ name: "On", value: "on" }, { name: "Off", value: "off" })))
  .addSubcommand((sub) => sub.setName("hide").setDescription("Stop others from following your linked character."))
  .addSubcommand((sub) => sub.setName("show").setDescription("Let others follow your linked character again."));

/** `/friends` (#67): friend online alerts. The flow lives in `modules/players/friends/friendActions.ts`. */
class FriendsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "friends", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return runFriendsCommand(interaction);
  }

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return friendsAutocomplete(interaction);
  }
}

export { FriendsCommand };
