import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { BAN_APPROVAL_PREFIX, pressBanApproval } from "../../command-actions/moderation/members/ban.js";
import { RateLimitedInteractionHandler } from "../../support/interactions/RateLimitedInteractionHandler.js";

/** Approve or Cancel on a ban that waits for a second staff member (#211). */
export class BanApprovalButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(BAN_APPROVAL_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressBanApproval(interaction);
  }
}
