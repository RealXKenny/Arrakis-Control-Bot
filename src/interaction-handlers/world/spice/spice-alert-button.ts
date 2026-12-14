import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { SPICE_ALERT_TOGGLE_ID, handleSpiceAlertToggle } from "../../../modules/world/spice/spiceAlerts.js";

export class SpiceAlertButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId === SPICE_ALERT_TOGGLE_ID ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleSpiceAlertToggle(interaction); }
}
