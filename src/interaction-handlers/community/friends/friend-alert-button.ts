import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { pressFriendAlertButton } from "../../../modules/players/friends/friendActions.js";
import { FRIEND_MUTE_PREFIX, FRIEND_PAUSE_ID } from "../../../modules/players/friends/friendAlerts.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * The buttons on a friend online DM (#67): `friends:mute:<follow id>` and `friends:pause`. They only ever change the
 * presser's own follows and settings, so a forwarded DM can't mute someone else's alerts.
 */
export class FriendAlertButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId === FRIEND_PAUSE_ID || interaction.customId.startsWith(FRIEND_MUTE_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressFriendAlertButton(interaction);
  }
}
