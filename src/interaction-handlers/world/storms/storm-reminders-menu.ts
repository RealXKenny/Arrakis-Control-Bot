import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { StringSelectMenuInteraction } from "discord.js";

import { saveStormReminders } from "../../../modules/world/storms/stormReminders.js";
import { STORM_REMINDER_MENU_ID } from "../../../modules/world/storms/stormReminderControls.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** `storm:reminders:pick`: saves the one or two times the member picked (#58). */
export class StormRemindersMenu extends RateLimitedInteractionHandler<StringSelectMenuInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.SelectMenu });
  }

  public override parse(interaction: StringSelectMenuInteraction) {
    return interaction.customId === STORM_REMINDER_MENU_ID && interaction.isStringSelectMenu() ? this.some() : this.none();
  }

  protected override handle(interaction: StringSelectMenuInteraction): Promise<void> {
    return saveStormReminders(interaction);
  }
}
