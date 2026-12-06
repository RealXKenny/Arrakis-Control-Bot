import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler";
import { UNBAN_PREFIX } from "../../../modules/moderation/honeypot/honeypotCopy";
import { handleHoneypotUnban } from "../../../modules/moderation/honeypot/honeypotUnban";

export class HoneypotUnbanButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }
  public override parse(interaction: ButtonInteraction) { return interaction.customId.startsWith(UNBAN_PREFIX) ? this.some() : this.none(); }
  protected override async handle(interaction: ButtonInteraction): Promise<void> { await handleHoneypotUnban(interaction); }
}
