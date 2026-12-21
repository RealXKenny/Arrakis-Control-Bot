import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { guildOverviewBody, guildOverviewRefusalText } from "../../../modules/players/guild/guildOverviewCard.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See your guild at a glance: who is online, the guild bank, operations and guild wars.";
const TITLE = "## Your guild";

export const data = new SlashCommandBuilder().setName("guild").setDescription(DESCRIPTION);

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

/**
 * `/guild` (#69): the member's in-game guild from the dashboard (`POST /api/v1/bot/guild-overview`). Always private:
 * the guild bank and who is online are for guildmates only, and the dashboard only answers them to a verified member.
 * In a DM the community server stands in, as for `/bank`.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const client = interaction.client.dashboardGuildOverview;
  if (!client) {
    await interaction.reply({ ...reply("Guild overviews are not set up on this bot (they need `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const actor = createActorContext(interaction, "guild");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  try {
    if (!guildId) throw new Error("No community server for /guild");
    const view = await client.view({ userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds });
    await interaction.editReply(reply(guildOverviewBody(view), view.guild ? PANEL_COLORS.info : PANEL_COLORS.warning));
  } catch (error: unknown) {
    if (error instanceof BankRefusedError) {
      await interaction.editReply(reply(guildOverviewRefusalText(error.code, error.reason), PANEL_COLORS.warning));
      return;
    }
    const older = error instanceof BankUnavailableError && error.reason === "unsupported";
    scopedLogger(container.logger, "PLAYERS").warn("Unable to reach the dashboard guild overview for /guild.", error);
    await interaction.editReply(reply(
      (older ? "The dashboard does not have guild overviews yet. Ask staff to update it." : "Your guild is unavailable right now. Please try again shortly.") + requestReference(error),
      PANEL_COLORS.danger,
    ));
  }
}

class GuildCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "guild", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { GuildCommand };
