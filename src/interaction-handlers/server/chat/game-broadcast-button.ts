import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { BROADCAST_CANCEL_PREFIX, BROADCAST_SEND_PREFIX } from "../../../modules/chat/broadcast/gameBroadcast.js";
import { pressBroadcastButton } from "../../../modules/chat/broadcast/gameBroadcastActions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * The `/server broadcast` preview buttons (#139): `game-broadcast:send:<token>` and `game-broadcast:cancel:<token>`.
 * The token is bound to the staff member who wrote the broadcast and is single use; Send re-checks the staff role.
 */
export class GameBroadcastButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const id = interaction.customId;
    return id.startsWith(BROADCAST_SEND_PREFIX) || id.startsWith(BROADCAST_CANCEL_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressBroadcastButton(interaction);
  }
}
