import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { BAN_APPEAL_BUTTON_PREFIX } from "../../../modules/moderation/appeals/banAppealCard.js";
import { openAppealForm } from "../../../modules/moderation/appeals/banAppealActions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** **Appeal** on a ban DM (#54): `ban-appeal:<guild id>` opens the appeal form when the member may appeal. */
export class BanAppealButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(BAN_APPEAL_BUTTON_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return openAppealForm(interaction);
  }
}
