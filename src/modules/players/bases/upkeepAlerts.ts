import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";

import type { DashboardReminder } from "../../../infrastructure/http/dashboard/DashboardReminderClient.js";
import type { UpkeepAlertSetting } from "../../../infrastructure/http/dashboard/DashboardBasesClient.js";

/** The Turn off button under each low-upkeep DM. */
export const UPKEEP_ALERTS_OFF_ID = "upkeep-alerts:off";

/**
 * The private answer after a member turns low-upkeep DMs on or off (`/base alerts`, or the DM's button), in English;
 * the bot's interaction localization translates it.
 */
export function upkeepAlertReply(setting: UpkeepAlertSetting): string {
  if (setting.status === "unlinked") return "Link your game character with the player link panel first, then try again.";
  if (setting.status === "limited") return "Too many changes. Try again in a minute.";
  if (setting.status === "unavailable") return "Upkeep DMs can't be changed right now. Please try again shortly.";
  // Narrowed by hand: the bot still compiles without strictNullChecks, which cannot narrow on `status`.
  const ok = setting as Extract<UpkeepAlertSetting, { status: "ok" }>;
  return ok.enabled
    ? "Upkeep DMs are on. You'll get a DM when a base's water or generator fuel runs low."
    : "Upkeep DMs are off. Turn them back on any time with /base alerts.";
}

/** A Turn off button under a low-upkeep DM; its label is localized with the DM. */
export function upkeepAlertComponents(item: DashboardReminder): ActionRowBuilder<ButtonBuilder>[] {
  if (item.kind !== "upkeep-low") return [];
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(UPKEEP_ALERTS_OFF_ID).setStyle(ButtonStyle.Secondary).setEmoji("🔕").setLabel("Turn off upkeep DMs"),
  )];
}
