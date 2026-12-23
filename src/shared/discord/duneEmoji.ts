import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

/**
 * The bot's own desert emoji. They belong to the Discord application, so they work in every server without permissions.
 * Panels are written with ordinary emoji; this swaps in ours as each message goes out. Until they have loaded, or where
 * one is missing, the ordinary emoji stays.
 */
const REPLACES: Readonly<Record<string, string>> = Object.freeze({
  "✅": "dune_check", "❌": "dune_cross", "⚠": "dune_warning", "🔒": "dune_lock", "🛡": "dune_shield", "⚔": "dune_blades",
  "💰": "dune_solari", "🏆": "dune_trophy", "🌪": "dune_storm", "⚙": "dune_gear", "📊": "dune_chart", "📈": "dune_chart",
  "📜": "dune_scroll", "🔔": "dune_bell", "📍": "dune_marker", "✨": "dune_spice", "🥇": "dune_first", "🥈": "dune_second",
  "🥉": "dune_third", "⏳": "dune_hourglass", "🎯": "dune_target", "💬": "dune_chat", "🧭": "dune_compass", "🏜": "dune_worm",
});
/** Code is left alone, so a command or a log line copies exactly as written. */
const SEGMENTS = /(```[\s\S]*?```|`[^`\n]*`)/u;
const UNICODE = new RegExp(`(${Object.keys(REPLACES).join("|")})\\uFE0F?`, "gu");

const ids = new Map<string, string>();

interface ApplicationEmojis {
  fetch(): Promise<{ values(): Iterable<{ id: string; name: string | null }> }>;
  create(options: { attachment: Buffer; name: string }): Promise<{ id: string; name: string | null }>;
}

/** Reads the application's emoji and uploads any of ours that are missing from `data/emojis`. */
async function loadDuneEmoji(emojis: ApplicationEmojis, directory: string = path.resolve("data", "emojis")): Promise<number> {
  for (const emoji of (await emojis.fetch()).values()) if (emoji.name) ids.set(emoji.name, emoji.id);
  for (const file of await readdir(directory)) {
    const name = path.basename(file, ".png");
    if (!file.endsWith(".png") || ids.has(name)) continue;
    ids.set(name, (await emojis.create({ attachment: await readFile(path.join(directory, file)), name })).id);
  }
  return ids.size;
}

const custom = (glyph: string): { id: string; name: string } | undefined => {
  const name = REPLACES[glyph.replace("\uFE0F", "")];
  const id = name ? ids.get(name) : undefined;
  return name && id ? { id, name } : undefined;
};

function duneText(text: string): string {
  if (!ids.size) return text;
  return text.split(SEGMENTS).map((part, index) => index % 2 ? part : part.replace(UNICODE, (match) => {
    const emoji = custom(match);
    return emoji ? `<:${emoji.name}:${emoji.id}>` : match;
  })).join("");
}

/** Swaps the emoji in a built message's panels, buttons and menus, in place. */
function decorateComponents(components: unknown): void {
  if (!ids.size || !Array.isArray(components)) return;
  for (const node of components as Record<string, unknown>[]) {
    if (!node || typeof node !== "object") continue;
    if (typeof node.content === "string") node.content = duneText(node.content);
    const emoji = node.emoji as { id?: string; name?: string } | undefined;
    const replacement = emoji && !emoji.id && emoji.name ? custom(emoji.name) : undefined;
    if (replacement) node.emoji = replacement;
    decorateComponents(node.components);
    decorateComponents(node.options);
    if (node.accessory) decorateComponents([node.accessory]);
  }
}

/**
 * Text with every swappable emoji, ordinary or ours, reduced to one mark. Panels are recognized by their headings,
 * which are written with ordinary emoji but read back from Discord with ours.
 */
const plainMarks = (text: string): string => text.replace(/<a?:dune_\w+:\d+>/gu, "¤").replace(UNICODE, "¤");

const resetDuneEmoji = (): void => ids.clear();

export { decorateComponents, duneText, loadDuneEmoji, plainMarks, resetDuneEmoji };
