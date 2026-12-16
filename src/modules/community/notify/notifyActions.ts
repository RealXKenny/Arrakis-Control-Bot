import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { DashboardDmSettingsClient } from "../../../infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import { applyNotifySwitch, notifyFailureText, notifyPanel, parseNotifySetId } from "./notifyPanel.js";

type Logger = Parameters<typeof scopedLogger>[0];

/**
 * The settings client for this interaction, or undefined when the bot has no dashboard or the press came from a
 * server the bot does not serve. DMs have no guild: the setting belongs to the member, not to a server.
 */
function sourceFor(interaction: ButtonInteraction | ChatInputCommandInteraction): DashboardDmSettingsClient | undefined {
  const source = interaction.client.dashboardDmSettings;
  if (interaction.guildId && !interaction.client.allowedGuildIds.includes(interaction.guildId)) return undefined;
  return source;
}

/**
 * Shows the member's DM switches privately: `/notify` and the "Notification settings" button under each DM. Only the
 * member who acted is ever read; the panel is ephemeral, so only they can press its switches.
 */
export async function openNotifyPanel(interaction: ButtonInteraction | ChatInputCommandInteraction, logger: Logger): Promise<void> {
  const source = sourceFor(interaction);
  if (!source) {
    await interaction.reply({ ...notifyPanel({ status: interaction.client.dashboardDmSettings ? "unavailable" : "missing" }), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const settings = await source.status(interaction.user.id);
    await interaction.editReply(notifyPanel(settings, source.settingsUrl));
  } catch (error: unknown) {
    scopedLogger(logger, "NOTIFY").warn("Unable to read the member's DM settings from the dashboard.", error);
    await interaction.editReply(notifyPanel({ status: "unavailable" }));
  }
}

/**
 * One switch on the panel. Reads the current settings first and sends the whole new list, so a change made on the
 * dashboard meanwhile is kept and pressing the same (stale) switch twice ends in the same state. The panel is then
 * redrawn from the dashboard's answer, never from what the bot assumed.
 */
export async function pressNotifySwitch(interaction: ButtonInteraction, logger: Logger): Promise<void> {
  const press = parseNotifySetId(interaction.customId);
  const source = sourceFor(interaction);
  if (!press || !source) {
    await interaction.reply({ content: notifyFailureText(source ? "unavailable" : "missing"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferUpdate();
  try {
    const current = await source.status(interaction.user.id);
    if (current.status !== "ok") {
      await interaction.followUp({ content: notifyFailureText(current.status), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    const ok = current as Extract<typeof current, { status: "ok" }>;
    const saved = await source.set(interaction.user.id, applyNotifySwitch(ok.off, press.kind, press.on));
    if (saved.status !== "ok") {
      await interaction.followUp({ content: notifyFailureText(saved.status), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    await interaction.editReply(notifyPanel(saved, source.settingsUrl));
  } catch (error: unknown) {
    scopedLogger(logger, "NOTIFY").warn("Unable to change the member's DM settings on the dashboard.", error);
    await interaction.followUp({ content: notifyFailureText("unavailable"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
}
