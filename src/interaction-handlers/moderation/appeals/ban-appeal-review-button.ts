import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { BAN_APPEAL_REVIEW_PREFIX } from "../../../modules/moderation/appeals/banAppealCard.js";
import { reviewAppeal } from "../../../modules/moderation/appeals/banAppealActions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** Accept and Decline on a ban appeal card (#54): `ban-appeal-review:<accept|decline>:<appeal id>`, Ban Members only. */
export class BanAppealReviewButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(BAN_APPEAL_REVIEW_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return reviewAppeal(interaction);
  }
}
