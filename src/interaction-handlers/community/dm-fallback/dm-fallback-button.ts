import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { pressDmFallbackButton } from "../../../modules/community/dm-fallback/dmFallbackActions.js";
import { DM_FALLBACK_OFF_PREFIX, DM_FALLBACK_SET_PREFIX } from "../../../modules/community/dm-fallback/dmFallback.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** Channel notices for closed DMs (#116): "Stop these notices" under a notice, and the on/off switch. */
export class DmFallbackButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(DM_FALLBACK_OFF_PREFIX) || interaction.customId.startsWith(DM_FALLBACK_SET_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressDmFallbackButton(interaction, this.container.logger);
  }
}
