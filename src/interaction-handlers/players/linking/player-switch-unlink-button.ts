import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { pressSwitchUnlink } from "../../../modules/players/linking/linkSwitchActions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

/** `player-switch-unlink` (#65): unlinks and requests the new character's code in one press; see `linkSwitchActions.ts`. */
class PlayerSwitchUnlinkButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, "player-switch-unlink") ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressSwitchUnlink(interaction);
  }
}

export { PlayerSwitchUnlinkButton };
