import { Command, container } from "@sapphire/framework";
import { ContainerBuilder, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { scopedLogger } from "../../../client/logger.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { buildStormPanel, loadStormTimeline, safeStormAlertConfig } from "../../../modules/world/storms/stormAnnouncement.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "storm", title: "Coriolis storm", subtitle: "Deep Desert forecast", detail: "Arrakis Control" };

export const data = new SlashCommandBuilder().setName("storm").setDescription("Show the Coriolis storm schedule and its stages.");

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  try {
    const now = Date.now();
    const panel = buildStormPanel(await loadStormTimeline(container.client, now), now, safeStormAlertConfig()?.roleId, Boolean(container.client.stormReminders));
    await interaction.editReply({
      components: panel.components,
      files: panel.files,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
  } catch (error: unknown) {
    scopedLogger(container.logger, "CORIOLIS STORM").error("Unable to retrieve the Coriolis storm schedule.", error);
    const card = new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.danger)
      .addTextDisplayComponents((text) => text.setContent("## Coriolis Storm Schedule"))
      .addTextDisplayComponents((text) => text.setContent("The live storm schedule is unavailable. Please try again shortly."));
    await interaction.editReply({ content: null, ...createV2Response([card], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  }
}

class StormCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "storm", description: "Show the Coriolis storm schedule and its stages.", preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { StormCommand };

