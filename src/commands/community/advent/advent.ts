import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { buildAdventView } from "../../../modules/advent/adventView.js";
import { createContainer, createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "advent", title: "Advent calendar", subtitle: "A new door every day", detail: "Free in-game gifts" };

const DESCRIPTION = "See today's advent calendar door and the free in-game gifts you can claim.";

export const data = new SlashCommandBuilder().setName("advent").setDescription(DESCRIPTION);

function message(body: string, color: number) {
  return { ...createV2Response([createContainer({ title: "## Arrakis Advent Calendar", body, color })], [], RESPONSE_BANNER), allowedMentions: { parse: [] } };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardAdvent;
  if (!source) {
    await interaction.reply({ ...message("The advent calendar is not set up on this bot (it needs `DASHBOARD_URL`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply();
  try {
    const view = buildAdventView(await source.getAdvent(), source.origin);
    await interaction.editReply({ ...createV2Response([view], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    scopedLogger(container.logger, "ADVENT").warn("Unable to read the dashboard advent calendar for /advent.", error);
    await interaction.editReply(message("The advent calendar is unavailable right now. Please try again shortly.", PANEL_COLORS.danger));
  }
}

class AdventCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "advent", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { AdventCommand };
