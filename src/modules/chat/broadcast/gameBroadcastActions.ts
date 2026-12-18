import { MessageFlags, type ActionRowBuilder, type ButtonBuilder, type ButtonInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { parseBroadcastId, sendBroadcast, takeBroadcast } from "./gameBroadcast.js";

const TITLE = "## Game chat broadcast";

/** The private Components V2 card for every `/server broadcast` reply and button answer. */
export function broadcastCard(body: string, color: number, rows: ActionRowBuilder<ButtonBuilder>[] = []) {
  return {
    components: [createContainer({ title: TITLE, body, color }), ...rows],
    allowedMentions: { parse: [] },
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

/**
 * The preview's **Send to game chat** and **Cancel** buttons (#139). Only the member who ran the command can press
 * them (the held preview is bound to them), and Send checks the staff role again at the press, so a member who lost
 * staff in the last five minutes cannot send. Every answer is private and replaces the preview, removing the buttons.
 */
export async function pressBroadcastButton(interaction: ButtonInteraction): Promise<void> {
  const parsed = parseBroadcastId(interaction.customId);
  const reply = (body: string, color: number) => interaction.reply({ ...broadcastCard(body, color), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
  if (!parsed) {
    await reply("This button is no longer valid. Run `/server broadcast` again.", PANEL_COLORS.warning);
    return;
  }
  const member = interaction.inCachedGuild() ? interaction.member : null;
  if (parsed.action === "send" && !hasStaffRole(member)) {
    await reply("You need a configured staff role to broadcast to game chat.", PANEL_COLORS.danger);
    return;
  }
  const held = takeBroadcast(parsed.token, interaction.user.id);
  if (held === "other") {
    await reply("Only the staff member who wrote this broadcast can send or cancel it.", PANEL_COLORS.warning);
    return;
  }
  if (held === "expired") {
    await reply("This preview expired. Run `/server broadcast` again.", PANEL_COLORS.warning);
    return;
  }
  if (parsed.action === "cancel") {
    await interaction.update(broadcastCard("Cancelled. Nothing was sent.", PANEL_COLORS.neutral));
    return;
  }
  const bridge = interaction.client.chatBridge;
  const storage = interaction.client.gameBroadcasts;
  if (!bridge || !storage) {
    await interaction.update(broadcastCard("The game chat bridge or the broadcast log is unavailable, so nothing was sent.", PANEL_COLORS.danger));
    return;
  }
  await interaction.deferUpdate();
  const log = scopedLogger(interaction.client.logger, "CHAT");
  try {
    const result = await sendBroadcast({
      storage,
      say: (place, text) => bridge.sayInGame(place, text),
      mirror: (place, text) => bridge.mirrorToDiscord(place, "Staff", text),
      audit: (title, lines) => interaction.client.auditLogger.send(title, lines),
      warn: (message, error) => log.warn(message, error),
      staffLabel: interaction.user.tag,
    }, held);
    const lines = result.sent.length
      ? [`Sent to game chat on ${result.sent.length} of ${held.maps.length} maps: ${result.sent.join(", ")}.`]
      : ["No map confirmed the broadcast."];
    if (result.failed.length) lines.push(`Not confirmed (not resent, so players there may not have seen it): ${result.failed.join(", ")}.`);
    lines.push("-# Logged. See `/server broadcast action:history`.");
    await interaction.editReply(broadcastCard(lines.join("\n"), result.failed.length ? PANEL_COLORS.warning : PANEL_COLORS.success));
  } catch (error: unknown) {
    log.warn("Unable to log a game chat broadcast; nothing was sent.", error);
    await interaction.editReply(broadcastCard("The broadcast could not be logged, so nothing was sent. Please try again shortly.", PANEL_COLORS.danger));
  }
}
