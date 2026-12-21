import { escapeMarkdown } from "discord.js";

import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";

interface LogStyle {
  icon: string;
  color: number;
}

const DEFAULT_STYLE: LogStyle = { icon: "📋", color: PANEL_COLORS.accent };

/** First match wins, so the more specific titles come first. */
const STYLES: readonly (readonly [RegExp, LogStyle])[] = [
  [/^member joined/i, { icon: "🟢", color: PANEL_COLORS.success }],
  [/^member left/i, { icon: "🔴", color: PANEL_COLORS.danger }],
  [/deleted/i, { icon: "🗑️", color: PANEL_COLORS.danger }],
  [/edited/i, { icon: "✏️", color: PANEL_COLORS.warning }],
  [/^voice/i, { icon: "🎧", color: PANEL_COLORS.violet }],
  [/^music/i, { icon: "🎵", color: PANEL_COLORS.violet }],
  [/^map/i, { icon: "🧭", color: PANEL_COLORS.info }],
  [/automod|link/i, { icon: "🤖", color: PANEL_COLORS.warning }],
  [/^audit log|report|application/i, { icon: "🛡️", color: PANEL_COLORS.warning }],
  [/restore|backup/i, { icon: "🗄️", color: PANEL_COLORS.warning }],
  [/^bot control/i, { icon: "⚙️", color: PANEL_COLORS.info }],
  [/^player|blueprint/i, { icon: "🎮", color: PANEL_COLORS.success }],
  [/^(command|button|menu|form)/i, { icon: "🖱️", color: PANEL_COLORS.accent }],
];

function logStyle(title: string): LogStyle {
  return STYLES.find(([pattern]) => pattern.test(title))?.[1] ?? DEFAULT_STYLE;
}

/** External or member text on one line, with Markdown disarmed. */
function safeLogText(value: string, maximum: number): string {
  return truncateDiscordText(escapeMarkdown(value.replace(/\s+/g, " ").trim()) || "Unknown", maximum);
}

/** A clickable mention plus the username, which stays readable after the member leaves. */
function userRef(user: { id?: string | null; tag?: string | null } | null | undefined): string {
  if (!user?.id) return safeLogText(user?.tag ?? "Unknown", 100);
  return user.tag ? `<@${user.id}> (${safeLogText(user.tag, 100)})` : `<@${user.id}>`;
}

/** `MemberRoleUpdate` or `duplicate-threads` → `Member role update` / `Duplicate threads`. */
function humanize(value: string): string {
  const words = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim().toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Unknown";
}

export { humanize, logStyle, safeLogText, userRef };
export type { LogStyle };
