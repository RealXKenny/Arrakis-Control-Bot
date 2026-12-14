import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { priceHistoryBody } from "../../../modules/market/priceHistoryCard.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See how an item's lowest market price moved over the last five days.";
const TITLE = "## Market price history";

export const data = new SlashCommandBuilder()
  .setName("market-history")
  .setDescription(DESCRIPTION)
  .addStringOption((option) => option.setName("item").setDescription("Item name or template ID.").setRequired(true).setMinLength(2).setMaxLength(100))
  .addIntegerOption((option) => option.setName("grade").setDescription("Only this grade.").setMinValue(0).setMaxValue(99))
  .addBooleanOption((option) => option.setName("public").setDescription("Show the answer to everyone in the channel."));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] } };
}

/** `/market-history`: observed lowest asks from the dashboard's market price history. Private unless `public` is set. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const source = interaction.client.dashboardMarketHistory;
  if (!source) {
    await interaction.reply({
      ...reply("Market price history is not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  const visible = interaction.options.getBoolean("public") === true;
  await interaction.deferReply(visible ? {} : { flags: MessageFlags.Ephemeral });
  try {
    const reading = await source.getHistory({
      userId: interaction.user.id,
      search: interaction.options.getString("item", true),
      grade: interaction.options.getInteger("grade"),
    });
    const color = reading.status === "ok" ? PANEL_COLORS.info : PANEL_COLORS.warning;
    await interaction.editReply({ ...reply(priceHistoryBody(reading), color), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    scopedLogger(container.logger, "MARKET").warn("Unable to read market price history from the dashboard.", error);
    await interaction.editReply({ ...reply("Market prices are unavailable right now. Please try again shortly.", PANEL_COLORS.danger), flags: MessageFlags.IsComponentsV2 });
  }
}

class MarketHistoryCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "market-history", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { MarketHistoryCommand };
