import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";

import { WELCOME_DM_OFF_ID, WELCOME_DM_ON_ID, welcomeDmChoice } from "../../../modules/community/welcome/welcomeDm.js";
import { scopedLogger } from "../../../client/logger.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * The welcome DM's opt-out and its undo (#101). The button sits in the member's own DM with the bot, so the presser is
 * the account it was sent to; the setting is keyed by `interaction.user.id` and never by anything in the custom id.
 */
export class WelcomeDmButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId === WELCOME_DM_OFF_ID || interaction.customId === WELCOME_DM_ON_ID ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const service = this.container.client.welcomeDms;
    const optedOut = interaction.customId === WELCOME_DM_OFF_ID;
    if (!service) {
      await interaction.reply({ content: "Welcome DM settings aren't available right now. Please try again later.", flags: MessageFlags.Ephemeral });
      return;
    }
    try {
      await service.setOptedOut(interaction.user.id, optedOut);
    } catch (error) {
      scopedLogger(this.container.logger, "COMMUNITY").warn("Couldn't save a welcome DM choice.", error);
      await interaction.reply({ content: "That didn't save. Please try again in a moment.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.update(welcomeDmChoice(optedOut));
  }
}
