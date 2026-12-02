import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger";
import { buildRoadmapView, type RoadmapStatus } from "../../../modules/roadmap/roadmapView";
import { createContainer, createV2Response } from "../../../shared/discord/componentFactory";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand";

const DESCRIPTION = "See what's being built, tested and planned for the bot and the dashboard.";

export const data = new SlashCommandBuilder()
  .setName("roadmap")
  .setDescription(DESCRIPTION)
  .addStringOption((option) => option.setName("status").setDescription("Only one stage of the roadmap.").addChoices(
    { name: "In development", value: "in-progress" },
    { name: "Testing", value: "testing" },
    { name: "Planned", value: "planned" },
    { name: "Released", value: "released" },
  ));

function message(body: string, color: number) {
  return { ...createV2Response([createContainer({ title: "## Arrakis Control Roadmap", body, color })]), allowedMentions: { parse: [] } };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardRoadmap;
  if (!source) {
    await interaction.reply({ ...message("The roadmap is not set up on this bot (it needs `DASHBOARD_URL`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply();
  try {
    const snapshot = await source.getRoadmap();
    const view = buildRoadmapView({ entries: snapshot.entries, status: interaction.options.getString("status") as RoadmapStatus | null, origin: source.origin, stale: snapshot.stale });
    await interaction.editReply({ components: [view], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    scopedLogger(container.logger, "ROADMAP").warn("Unable to read the dashboard roadmap for /roadmap.", error);
    await interaction.editReply(message("The roadmap is unavailable right now. Please try again shortly.", PANEL_COLORS.danger));
  }
}

class RoadmapCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "roadmap", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { RoadmapCommand };
