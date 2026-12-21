import { ButtonBuilder, ButtonStyle } from "discord.js";

/**
 * Custom ids and the panel button for personal storm reminders (#58). Kept apart from `stormReminders.ts` so the storm
 * panel (`stormAnnouncement.ts`) can show the button without an import cycle.
 */
const STORM_REMINDER_BUTTON_ID = "storm:reminders";
const STORM_REMINDER_MENU_ID = "storm:reminders:pick";
const STORM_REMINDER_OFF_ID = "storm:reminders:off";

/** The storm panel's button that opens the private picker. */
function stormReminderButton(): ButtonBuilder {
  return new ButtonBuilder().setCustomId(STORM_REMINDER_BUTTON_ID).setLabel("DM reminders").setEmoji("✉️").setStyle(ButtonStyle.Secondary);
}

export { STORM_REMINDER_BUTTON_ID, STORM_REMINDER_MENU_ID, STORM_REMINDER_OFF_ID, stormReminderButton };
