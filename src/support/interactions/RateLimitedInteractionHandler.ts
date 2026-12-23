import { InteractionHandler } from "@sapphire/framework";
import { MessageFlags, type AnySelectMenuInteraction, type ButtonInteraction, type Interaction, type ModalSubmitInteraction } from "discord.js";
import { scopedLogger } from "../../client/logger.js";
import { describeInteraction, isUnknownInteractionError } from "./interactionResponses.js";

type SupportedInteraction = ButtonInteraction | AnySelectMenuInteraction | ModalSubmitInteraction;

abstract class RateLimitedInteractionHandler<TInteraction extends SupportedInteraction> extends InteractionHandler {
  public override async run(interaction: Interaction): Promise<void> {
    const componentInteraction = interaction as TInteraction;
    const key = `${componentInteraction.user.id}:${componentInteraction.customId}`;

    if (!this.container.client.interactionRateLimiter.allow(key)) {
      await respondWithRateLimit(componentInteraction);
      return;
    }

    try {
      await this.handle(componentInteraction);
    } catch (error: unknown) {
      // Discord no longer knows the press, so nothing can be answered; the member can press again.
      if (!isUnknownInteractionError(error)) throw error;
      scopedLogger(this.container.logger, "INTERACTIONS").warn(`Ignored expired ${describeInteraction(componentInteraction)} interaction token.`, { interactionId: componentInteraction.id });
    }
  }

  protected abstract handle(interaction: TInteraction): Promise<void>;
}

async function respondWithRateLimit(interaction: SupportedInteraction): Promise<void> {
  try {
    if (interaction.deferred) {
      await interaction.editReply({ content: "Please wait a moment before trying that again." });
    } else if (interaction.replied) {
      await interaction.followUp({ content: "Please wait a moment before trying that again.", flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: "Please wait a moment before trying that again.", flags: MessageFlags.Ephemeral });
    }
  } catch (error: unknown) {
    if (!isUnknownInteractionError(error)) throw error;
  }
}

export { RateLimitedInteractionHandler, respondWithRateLimit };
