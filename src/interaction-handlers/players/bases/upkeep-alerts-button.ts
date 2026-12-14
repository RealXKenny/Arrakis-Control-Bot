import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { UPKEEP_ALERTS_OFF_ID, upkeepAlertReply } from "../../../modules/players/bases/upkeepAlerts.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * Turn off under a low-upkeep DM. Pressed in the member's DMs, so there is no guild or roles: turning DMs off needs
 * neither, and the dashboard only ever changes the setting of the member who pressed it.
 */
export class UpkeepAlertsButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId === UPKEEP_ALERTS_OFF_ID ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const client = interaction.client.dashboardBases;
    const guildId = interaction.guildId ?? interaction.client.allowedGuildIds?.[0];
    if (!client || !guildId || (interaction.guildId && !interaction.client.allowedGuildIds.includes(interaction.guildId))) {
      await interaction.reply({ content: upkeepAlertReply({ status: "unavailable" }), flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const setting = await client.upkeepAlerts({ userId: interaction.user.id, guildId, username: interaction.user.username, roleIds: [] }, "off");
      await interaction.editReply({ content: upkeepAlertReply(setting), allowedMentions: { parse: [] } });
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "BASES").warn("Unable to turn off upkeep DMs on the dashboard.", error);
      await interaction.editReply({ content: upkeepAlertReply({ status: "unavailable" }) });
    }
  }
}
