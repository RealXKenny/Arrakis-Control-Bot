import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { switchCharacterModal } from "../../../modules/players/linking/linkCards.js";
import { replyLinkingNotSetUp } from "../../../support/interactions/adapterFailureReply.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

/** `player-switch` (#65): opens the new-character form. No lookup runs first, because a modal cannot follow a defer. */
const handler = {
  customId: "player-switch",

  async execute(interaction: ButtonInteraction): Promise<void> {
    // Without the adapter the form could never be submitted, so say so now instead of after the member types a name.
    if (!container.client.discordAdapter) {
      await replyLinkingNotSetUp(interaction);
      return;
    }
    await interaction.showModal(switchCharacterModal());
  },
};

class PlayerSwitchButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, handler.customId) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { PlayerSwitchButton };
