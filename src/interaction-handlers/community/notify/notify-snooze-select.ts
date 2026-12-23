import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { StringSelectMenuInteraction } from "discord.js";

import { pickNotifySnooze } from "../../../modules/community/notify/notifyActions.js";
import { NOTIFY_SNOOZE_ID } from "../../../modules/community/notify/notifyPanel.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** The snooze menu on the `/notify` panel (roadmap b227). The panel is ephemeral, so only its member can use it. */
export class NotifySnoozeSelect extends RateLimitedInteractionHandler<StringSelectMenuInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.SelectMenu });
  }

  public override parse(interaction: StringSelectMenuInteraction) {
    return interaction.customId === NOTIFY_SNOOZE_ID ? this.some() : this.none();
  }

  protected override handle(interaction: StringSelectMenuInteraction): Promise<void> {
    return pickNotifySnooze(interaction, this.container.logger);
  }
}
