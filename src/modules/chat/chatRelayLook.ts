import { escapeMarkdown } from "discord.js";

/** Discord's built-in default avatars: six colours, public, no hosting needed. */
const DEFAULT_AVATARS = 6;

/** Words Discord refuses anywhere in a webhook name. */
const FORBIDDEN_NAME = /discord|clyde/i;

/** Same player, same colour: a stable pick from Discord's default avatars. */
export function relayAvatarUrl(playerName: string): string {
  let hash = 0;
  for (const char of playerName.toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return `https://cdn.discordapp.com/embed/avatars/${hash % DEFAULT_AVATARS}.png`;
}

/**
 * The name a relayed line shows under, such as "Keane · Hagga Basin" or "Keane · Proximity".
 * Undefined when Discord would refuse it as a webhook name; the caller then posts a plain bot line.
 */
export function relayWebhookName(playerName: string, label: string): string | undefined {
  const player = playerName.replace(/\s+/g, " ").trim().slice(0, 40) || "Player";
  const name = `${player} · ${label.replace(/\s+/g, " ").trim()}`.slice(0, 80);
  return FORBIDDEN_NAME.test(name) ? undefined : name;
}

/** The plain line used when webhooks are off or not allowed: "**Keane** `Hagga Basin` text". */
export function relayFallbackLine(playerName: string, label: string, text: string): string {
  const line = `**${escapeMarkdown(playerName.slice(0, 100))}** \`${label.replace(/`/g, "'")}\` ${escapeMarkdown(text)}`;
  return clip(line);
}

/** The message text a webhook posts: the player's words, markdown-escaped, within Discord's 2,000 limit. */
export function relayWebhookText(text: string): string {
  return clip(escapeMarkdown(text));
}

function clip(content: string): string {
  return content.length > 2_000 ? content.slice(0, 1_999) + "…" : content;
}
