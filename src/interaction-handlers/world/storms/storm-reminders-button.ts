import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { openStormReminders, saveStormReminders } from "../../../modules/world/storms/stormReminders.js";
import { STORM_REMINDER_BUTTON_ID, STORM_REMINDER_OFF_ID } from "../../../modules/world/storms/stormReminderControls.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** `storm:reminders` opens the private picker (#58); `storm:reminders:off` turns the presser's reminders off. */
export class StormRemindersButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId === STORM_REMINDER_BUTTON_ID || interaction.customId === STORM_REMINDER_OFF_ID ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return interaction.customId === STORM_REMINDER_OFF_ID ? saveStormReminders(interaction) : openStormReminders(interaction);
  }
}
