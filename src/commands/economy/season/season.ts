import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { seasonBody, seasonPassButton, seasonRefusalText } from "../../../modules/players/seasons/seasonCard.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See your season pass level, points and next reward, and which rewards you have claimed.";
const TITLE = "## Season pass";

export const data = new SlashCommandBuilder().setName("season").setDescription(DESCRIPTION);

function reply(body: string, color: number, url?: string) {
  const card = createContainer({
    title: TITLE,
    body,
    color,
    children: url ? [(builder) => builder.addActionRowComponents((row) => row.setComponents(seasonPassButton(url)))] : [],
  });
  return { components: [card], allowedMentions: { parse: [] } };
}

/**
 * `/season` (#134): the member's season pass from the dashboard (`POST /api/v1/bot/season`), always private. The
 * dashboard owns the season, the points and every reward's claim state, and the Portal's season card shows the same
 * summary. The bot sends only the member who ran it, claims nothing and keeps no state; the button opens the pass,
 * where rewards are claimed and points are synced.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const seasons = interaction.client.dashboardSeason;
  if (!seasons) {
    await interaction.reply({
      ...reply("The season pass is not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning),
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const actor = createActorContext(interaction, "season");
  // In a DM the community server stands in; the dashboard only accepts that one.
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  try {
    if (!guildId) throw new Error("No community server for the season pass");
    const view = await seasons.view({ userId: actor.userId, guildId });
    await interaction.editReply({ ...reply(seasonBody(view), view.pass ? PANEL_COLORS.info : PANEL_COLORS.neutral, view.url), flags: MessageFlags.IsComponentsV2 });
  } catch (error: unknown) {
    if (error instanceof BankRefusedError) {
      await interaction.editReply({ ...reply(seasonRefusalText(error.code, error.reason), PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 });
      return;
    }
    const older = error instanceof BankUnavailableError && error.reason === "unsupported";
    scopedLogger(container.logger, "PLAYERS").warn("Unable to read the member's season pass from the dashboard for /season.", error);
    await interaction.editReply({
      ...reply((older
        ? "The dashboard does not have the season pass in Discord yet. Ask staff to update it."
        : "The season pass is unavailable right now. Please try again shortly.") + requestReference(error), PANEL_COLORS.danger),
      flags: MessageFlags.IsComponentsV2,
    });
  }
}

class SeasonCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "season", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { SeasonCommand };
