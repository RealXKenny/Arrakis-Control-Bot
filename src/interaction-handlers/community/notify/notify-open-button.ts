import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { openNotifyPanel } from "../../../modules/community/notify/notifyActions.js";
import { NOTIFY_OPEN_ID } from "../../../modules/community/notify/notifyPanel.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** "Notification settings" under each DM from the dashboard feed: opens the member's `/notify` panel privately. */
export class NotifyOpenButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId === NOTIFY_OPEN_ID ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return openNotifyPanel(interaction, this.container.logger);
  }
}
