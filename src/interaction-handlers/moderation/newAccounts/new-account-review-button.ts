import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { NEW_ACCOUNT_BUTTON_PREFIX } from "../../../modules/moderation/newAccounts/newAccountCard.js";
import { handleNewAccountButton } from "../../../modules/moderation/newAccounts/newAccountButtons.js";

/** Approve and Kick on a new account review card (#80): `new-account:approve:<userId>`, `new-account:kick:<userId>`. */
export class NewAccountReviewButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId.startsWith(NEW_ACCOUNT_BUTTON_PREFIX) ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleNewAccountButton(interaction); }
}
