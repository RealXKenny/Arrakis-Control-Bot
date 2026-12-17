import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ModalSubmitInteraction } from "discord.js";

import { BAN_APPEAL_MODAL_PREFIX } from "../../../modules/moderation/appeals/banAppealCard.js";
import { submitAppeal } from "../../../modules/moderation/appeals/banAppealActions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** The ban appeal form (#54): `ban-appeal-modal:<guild id>` sends the appeal to staff. */
export class BanAppealModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return interaction.customId.startsWith(BAN_APPEAL_MODAL_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ModalSubmitInteraction): Promise<void> {
    return submitAppeal(interaction);
  }
}
