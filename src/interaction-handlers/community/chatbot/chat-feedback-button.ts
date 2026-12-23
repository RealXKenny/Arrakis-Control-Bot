import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { CHAT_FEEDBACK_PREFIX, pressChatFeedbackButton } from "../../../modules/community/chatbot/chatbotControls.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** 👍 / 👎 under a chatbot answer (#214). */
export class ChatFeedbackButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(CHAT_FEEDBACK_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressChatFeedbackButton(interaction);
  }
}
