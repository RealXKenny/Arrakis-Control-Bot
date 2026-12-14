import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { handleStormAlertToggle } from "../../../modules/world/storms/stormAlertToggle.js";
import { STORM_ALERT_TOGGLE_ID } from "../../../modules/world/storms/stormAnnouncement.js";

export class StormAlertButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId === STORM_ALERT_TOGGLE_ID ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleStormAlertToggle(interaction); }
}
