import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { TRIVIA_PREFIX, triviaResult } from "../../../modules/community/trivia/trivia.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** An answer to `/trivia` (#207): the question is replaced by the result, so it can be answered once. */
export class TriviaAnswerButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(TRIVIA_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    await interaction.update({ content: triviaResult(interaction.customId) ?? "That question is gone. Run /trivia again.", components: [] });
  }
}
