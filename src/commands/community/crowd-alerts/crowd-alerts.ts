import { Command } from "@sapphire/framework";
import { SlashCommandBuilder } from "discord.js";

import { runCrowdAlertsCommand } from "../../../modules/players/crowd-alerts/crowdAlerts.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Get a DM when the game server becomes quiet enough to join, or busy.";

export const data = new SlashCommandBuilder()
  .setName("crowd-alerts")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub
    .setName("quiet")
    .setDescription("Get a DM when this many players or fewer are online.")
    .addIntegerOption((option) => option.setName("players").setDescription("Online players (0 to 1000).").setRequired(true).setMinValue(0).setMaxValue(1_000)))
  .addSubcommand((sub) => sub
    .setName("busy")
    .setDescription("Get a DM when this many players or more are online.")
    .addIntegerOption((option) => option.setName("players").setDescription("Online players (1 to 1000).").setRequired(true).setMinValue(1).setMaxValue(1_000)))
  .addSubcommand((sub) => sub.setName("show").setDescription("Show your server alerts."))
  .addSubcommand((sub) => sub
    .setName("off")
    .setDescription("Turn your server alerts off.")
    .addStringOption((option) => option.setName("which").setDescription("Which alert to turn off (both if empty).").addChoices({ name: "Quiet", value: "quiet" }, { name: "Busy", value: "busy" }, { name: "Both", value: "both" })));

/** `/crowd-alerts` (#137): server busy and quiet alerts. The flow lives in `modules/players/crowd-alerts/crowdAlerts.ts`. */
class CrowdAlertsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "crowd-alerts", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return runCrowdAlertsCommand(interaction);
  }
}

export { CrowdAlertsCommand };
