import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { factionBody } from "../../../modules/players/factions/factionBar.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See how many players are Atreides, Harkonnen or neutral.";
const TITLE = "## Atreides vs Harkonnen";

export const data = new SlashCommandBuilder()
  .setName("factions")
  .setDescription(DESCRIPTION)
  .addBooleanOption((option) => option.setName("private").setDescription("Only show the answer to you."));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/** `/factions`: one bar with Atreides (green), neutral (white) and Harkonnen (red), from the dashboard's count. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardFactions;
  if (!source) {
    await interaction.reply({
      ...reply("The faction count is not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  const flags = interaction.options.getBoolean("private") ? MessageFlags.Ephemeral : undefined;
  await interaction.deferReply(flags ? { flags } : {});
  try {
    const split = await source.getFactions();
    await interaction.editReply({ ...reply(factionBody(split), PANEL_COLORS.info), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "FACTIONS").warn("Unable to read the dashboard faction count for /factions.", error);
    await interaction.editReply({ ...reply("The faction count is unavailable right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

class FactionsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "factions", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { FactionsCommand };
