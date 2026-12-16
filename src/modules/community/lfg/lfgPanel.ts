import { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, SeparatorSpacingSize, escapeMarkdown, type MessageCreateOptions, type MessageEditOptions } from "discord.js";

import type { LfgPost } from "../../../infrastructure/database/lfg/LfgRepository.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/** What a group is for. The value is stored; the label and emoji are shown. */
const LFG_ACTIVITIES = Object.freeze([
  { value: "dungeon", label: "Dungeon run", emoji: "🗝️" },
  { value: "pvp", label: "PvP", emoji: "⚔️" },
  { value: "deep-desert", label: "Deep Desert trip", emoji: "🏜️" },
  { value: "spice", label: "Spice harvest", emoji: "🟠" },
  { value: "other", label: "Something else", emoji: "🎯" },
] as const);

const JOIN_PREFIX = "lfg-join:";
const LEAVE_PREFIX = "lfg-leave:";
const CLOSE_PREFIX = "lfg-close:";

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

function activityOf(value: string): (typeof LFG_ACTIVITIES)[number] {
  return LFG_ACTIVITIES.find((activity) => activity.value === value) ?? LFG_ACTIVITIES.at(-1)!;
}

const CLOSED_TEXT: Record<NonNullable<LfgPost["closedReason"]>, string> = {
  full: "**Closed:** the group is full.",
  expired: "**Closed:** the time ran out.",
  host: "**Closed** by the host.",
};

/**
 * The group post (#51): the role ping on the first line (Discord only pings it when the post is first sent), the
 * activity, the host, the free spots, when it closes and who is in, with Join, Leave and Close buttons that are
 * disabled once the post is closed.
 */
function buildLfgMessage(post: LfgPost): MessageCreateOptions & MessageEditOptions {
  const activity = activityOf(post.activity);
  const open = !post.closed;
  const free = Math.max(0, post.spots - post.memberIds.length);
  const lines = [
    `**Host:** <@${post.hostId}>`,
    `**Group:** ${post.memberIds.length}/${post.spots}${open ? ` · ${free} spot${free === 1 ? "" : "s"} left` : ""}`,
    open ? `**Closes** <t:${seconds(post.closesAt)}:R> (<t:${seconds(post.closesAt)}:t>)` : CLOSED_TEXT[post.closedReason ?? "host"],
  ];
  if (post.note) lines.push(`**Note:** ${escapeMarkdown(post.note)}`);
  const card = new ContainerBuilder().setAccentColor(open ? PANEL_COLORS.accent : PANEL_COLORS.neutral);
  if (post.roleId) card.addTextDisplayComponents((text) => text.setContent(`-# <@&${post.roleId}> · Looking for group`));
  card
    .addTextDisplayComponents((text) => text.setContent(`## ${activity.emoji} ${activity.label}\n### ${escapeMarkdown(post.title)}`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(lines.join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`**In the group**\n${post.memberIds.map((id, index) => `${index + 1}. <@${id}>${id === post.hostId ? " (host)" : ""}`).join("\n")}`))
    .addActionRowComponents((row) => row.setComponents(
      new ButtonBuilder().setCustomId(`${JOIN_PREFIX}${post.id}`).setLabel("Join").setStyle(ButtonStyle.Success).setDisabled(!open),
      new ButtonBuilder().setCustomId(`${LEAVE_PREFIX}${post.id}`).setLabel("Leave").setStyle(ButtonStyle.Secondary).setDisabled(!open),
      new ButtonBuilder().setCustomId(`${CLOSE_PREFIX}${post.id}`).setLabel("Close").setStyle(ButtonStyle.Danger).setDisabled(!open),
    ))
    .addTextDisplayComponents((text) => text.setContent(`-# Group #${post.id} · Closes when full or when the time runs out. Only the host or staff can close it early.`));
  // Pings never repeat on edits; the first send passes the role in its own allowedMentions.
  return { components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** Reads `lfg-join:12` and the like; null for anything else. */
function parseLfgButton(customId: string): { action: "join" | "leave" | "close"; id: number } | null {
  const match = /^lfg-(join|leave|close):(\d{1,15})$/.exec(customId);
  return match ? { action: match[1] as "join" | "leave" | "close", id: Number(match[2]) } : null;
}

export { CLOSE_PREFIX, JOIN_PREFIX, LEAVE_PREFIX, LFG_ACTIVITIES, activityOf, buildLfgMessage, parseLfgButton };
