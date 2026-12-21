import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { pressNotifySwitch } from "../../../modules/community/notify/notifyActions.js";
import { NOTIFY_SET_PREFIX } from "../../../modules/community/notify/notifyPanel.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * A switch on the `/notify` panel (`notify:set:<kind>:<on|off>`). The panel is ephemeral, so only the member who
 * opened it can press it, and the dashboard only ever changes the presser's own setting.
 */
export class NotifySetButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(NOTIFY_SET_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressNotifySwitch(interaction, this.container.logger);
  }
}
