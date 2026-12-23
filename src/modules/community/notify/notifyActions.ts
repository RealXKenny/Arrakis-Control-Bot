import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction, type StringSelectMenuInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { DashboardDmSettingsClient } from "../../../infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import { applyNotifySwitch, notifyFailureText, notifyPanel, parseNotifySetId, parseSnoozeValue } from "./notifyPanel.js";

type Logger = Parameters<typeof scopedLogger>[0];

/**
 * The settings client for this interaction, or undefined when the bot has no dashboard or the press came from a
 * server the bot does not serve. DMs have no guild: the setting belongs to the member, not to a server.
 */
function sourceFor(interaction: ButtonInteraction | ChatInputCommandInteraction | StringSelectMenuInteraction): DashboardDmSettingsClient | undefined {
  const source = interaction.client.dashboardDmSettings;
  if (interaction.guildId && !interaction.client.allowedGuildIds.includes(interaction.guildId)) return undefined;
  return source;
}

/**
 * The member's channel notice setting (#116) for the panel, or null when no notice channel is set or it cannot be
 * read (the switch is then left out rather than shown in an unknown state).
 */
async function fallbackState(interaction: ButtonInteraction | ChatInputCommandInteraction | StringSelectMenuInteraction, logger: Logger): Promise<boolean | null> {
  const service = interaction.client.dmFallback;
  if (!service?.configured) return null;
  try {
    return await service.enabled(interaction.user.id);
  } catch (error: unknown) {
    scopedLogger(logger, "NOTIFY").warn("Unable to read the member's channel notice setting.", error);
    return null;
  }
}

/**
 * Shows the member's DM switches privately: `/notify` and the "Notification settings" button under each DM. Only the
 * member who acted is ever read; the panel is ephemeral, so only they can press its switches.
 */
export async function openNotifyPanel(interaction: ButtonInteraction | ChatInputCommandInteraction, logger: Logger): Promise<void> {
  const source = sourceFor(interaction);
  if (!source) {
    // Without dashboard settings the panel answers at once; the bot's own channel notice switch is still offered.
    const fallback = await fallbackState(interaction, logger);
    await interaction.reply({ ...notifyPanel({ status: interaction.client.dashboardDmSettings ? "unavailable" : "missing" }, undefined, fallback), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const fallback = await fallbackState(interaction, logger);
  try {
    const settings = await source.status(interaction.user.id);
    await interaction.editReply(notifyPanel(settings, source.settingsUrl, fallback));
  } catch (error: unknown) {
    scopedLogger(logger, "NOTIFY").warn("Unable to read the member's DM settings from the dashboard.", error);
    await interaction.editReply(notifyPanel({ status: "unavailable" }, undefined, fallback));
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
    await interaction.editReply(notifyPanel(saved, source.settingsUrl, await fallbackState(interaction, logger)));
  } catch (error: unknown) {
    scopedLogger(logger, "NOTIFY").warn("Unable to change the member's DM settings on the dashboard.", error);
    await interaction.followUp({ content: notifyFailureText("unavailable"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
}

/** The snooze menu on the panel: one kind quiet for a week, or awake again. */
export async function pickNotifySnooze(interaction: StringSelectMenuInteraction, logger: Logger): Promise<void> {
  const choice = parseSnoozeValue(interaction.values[0] ?? "");
  const source = sourceFor(interaction);
  if (!choice || !source) {
    await interaction.reply({ content: notifyFailureText(source ? "unavailable" : "missing"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferUpdate();
  try {
    const saved = await source.snooze(interaction.user.id, choice.kind, choice.days);
    if (saved.status !== "ok") {
      await interaction.followUp({ content: notifyFailureText(saved.status), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    await interaction.editReply(notifyPanel(saved, source.settingsUrl, await fallbackState(interaction, logger)));
  } catch (error: unknown) {
    scopedLogger(logger, "NOTIFY").warn("Unable to snooze a DM kind on the dashboard.", error);
    await interaction.followUp({ content: notifyFailureText("unavailable"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }
}
