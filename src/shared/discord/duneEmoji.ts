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
  "⚡": "dune_star", "🏹": "dune_blade", "🏓": "dune_orb_orange",
  "✦": "dune_star", "🌟": "dune_star", "⭐": "dune_star", "☑": "dune_done", "🛠": "dune_tools", "🔧": "dune_tools",
  "🧰": "dune_tools", "🔴": "dune_orb_red", "🟡": "dune_orb_yellow", "🟢": "dune_orb_green", "🟠": "dune_orb_orange", "⚪": "dune_orb_white",
  "⚫": "dune_orb_dark", "🟩": "dune_block_green", "🟥": "dune_block_red", "⬜": "dune_block_white", "⬛": "dune_block_dark", "🏦": "dune_bank",
  "🏪": "dune_bank", "🔨": "dune_hammer", "🏗": "dune_crane", "🎉": "dune_feast", "🎆": "dune_feast", "🔕": "dune_bell_off",
  "📋": "dune_tablet", "🗂": "dune_tablet", "🏛": "dune_palace", "🏰": "dune_palace", "📦": "dune_crate", "🎮": "dune_pad",
  "👥": "dune_crew", "🙋": "dune_crew", "👤": "dune_member", "🎵": "dune_music", "🗺": "dune_map", "🔄": "dune_cycle",
  "🔁": "dune_cycle", "⏫": "dune_cycle", "💡": "dune_idea", "⚖": "dune_scales", "🔥": "dune_flame", "⛏": "dune_pick",
  "🔗": "dune_link", "🔊": "dune_sound", "📢": "dune_sound", "🎙": "dune_sound", "🔇": "dune_mute", "🔎": "dune_lens",
  "🔍": "dune_lens", "💾": "dune_save", "💽": "dune_save", "🌐": "dune_globe", "🌎": "dune_globe", "🌍": "dune_globe",
  "💤": "dune_sleep", "🐢": "dune_beetle", "🐛": "dune_beetle", "🌵": "dune_cactus", "🖥": "dune_screen", "💻": "dune_screen",
  "⏸": "dune_pause", "⏭": "dune_skip", "🌙": "dune_moon", "👋": "dune_hand", "✋": "dune_hand", "🛰": "dune_probe",
  "📡": "dune_probe", "🤖": "dune_android", "🤝": "dune_pact", "👢": "dune_boot", "🔌": "dune_plug", "🗄": "dune_vault",
  "🎁": "dune_gift", "🎧": "dune_headset", "📖": "dune_book", "📚": "dune_book", "🎒": "dune_pack", "🧾": "dune_receipt",
  "📰": "dune_receipt", "🚪": "dune_door", "🆘": "dune_aid", "🦅": "dune_hawk", "🕊": "dune_hawk", "🐍": "dune_serpent",
  "🧊": "dune_ice", "☠": "dune_skull", "🧹": "dune_broom", "🎖": "dune_medal", "🧪": "dune_flask", "🚙": "dune_buggy",
  "👍": "dune_thumb_up", "👎": "dune_thumb_down", "🔹": "dune_bit", "🧩": "dune_bit", "➖": "dune_minus", "➕": "dune_plus",
  "🗑": "dune_trash", "🎄": "dune_tree", "💧": "dune_water", "🩸": "dune_water", "🍯": "dune_jar", "✏": "dune_quill",
  "📝": "dune_quill", "☕": "dune_cup", "📅": "dune_calendar", "⛔": "dune_blocked", "🚫": "dune_blocked", "🧵": "dune_thread",
  "🎲": "dune_dice", "❓": "dune_question", "ℹ": "dune_info", "📬": "dune_mail", "✉": "dune_mail", "🧠": "dune_mind",
  "🦂": "dune_scorpion", "🖱": "dune_pointer", "💱": "dune_trade", "📉": "dune_fall", "🚨": "dune_alarm", "🏠": "dune_house",
  "🗡": "dune_blade", "💎": "dune_gem", "🚩": "dune_flag", "🏁": "dune_flag", "🗝": "dune_key", "👁": "dune_eye",
  "🎭": "dune_eye", "💖": "dune_heart", "🔓": "dune_unlock", "🗳": "dune_chat", "✖": "dune_cross", "📌": "dune_marker",
  "⏱": "dune_hourglass", "⏰": "dune_hourglass", "🔐": "dune_shield", "🌱": "dune_sprout", "🎫": "dune_receipt", "🕐": "dune_clock_1",
  "🕑": "dune_clock_2", "🕒": "dune_clock_3", "🕓": "dune_clock_4", "🕔": "dune_clock_5", "🕕": "dune_clock_6", "🕖": "dune_clock_7",
  "🕗": "dune_clock_8", "🕘": "dune_clock_9", "🕙": "dune_clock_10", "🕚": "dune_clock_11", "🕛": "dune_clock_12", "🕜": "dune_clock_1_30",
  "🕝": "dune_clock_2_30", "🕞": "dune_clock_3_30", "🕟": "dune_clock_4_30", "🕠": "dune_clock_5_30", "🕡": "dune_clock_6_30", "🕢": "dune_clock_7_30",
  "🕣": "dune_clock_8_30", "🕤": "dune_clock_9_30", "🕥": "dune_clock_10_30", "🕦": "dune_clock_11_30", "🕧": "dune_clock_12_30",
  "0⃣": "dune_num_0", "1⃣": "dune_num_1", "2⃣": "dune_num_2", "3⃣": "dune_num_3", "4⃣": "dune_num_4", "5⃣": "dune_num_5", "6⃣": "dune_num_6", "7⃣": "dune_num_7", "8⃣": "dune_num_8", "9⃣": "dune_num_9",
  "🔟": "dune_num_10", "▰": "dune_bar_full", "▱": "dune_bar_empty", "▲": "dune_up", "▼": "dune_down", "▫": "dune_dot",
  "▶": "dune_play", "⌛": "dune_hourglass", "↩": "dune_undo", "↔": "dune_swap",
});
/** Code is left alone, so a command or a log line copies exactly as written. */
const SEGMENTS = /(```[\s\S]*?```|`[^`\n]*`)/u;
/** Keys are written without the variation selector; a keycap such as 1️⃣ carries it in the middle. */
const pattern = (key: string): string => key.replace("\u20E3", "\\uFE0F?\u20E3");
const UNICODE = new RegExp(`(${Object.keys(REPLACES).map(pattern).join("|")})\\uFE0F?`, "gu");
/** Progress bars are the first to stay ordinary when a message has no room for the longer custom tags. */
const BARS = new Set(["dune_bar_full", "dune_bar_empty"]);
/** Discord's limits, which count the whole `<:name:id>` tag. */
const COMPONENT_TEXT_LIMIT = 4_000;
const CONTENT_LIMIT = 2_000;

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

function swap(text: string, bars: boolean): string {
  return text.split(SEGMENTS).map((part, index) => index % 2 ? part : part.replace(UNICODE, (match) => {
    const emoji = custom(match);
    return emoji && (bars || !BARS.has(emoji.name)) ? `<:${emoji.name}:${emoji.id}>` : match;
  })).join("");
}

/** The text with our emoji, giving up the bars and then the swap altogether rather than exceeding `limit`. */
function duneText(text: string, limit: number = Number.POSITIVE_INFINITY): string {
  if (!ids.size) return text;
  for (const bars of [true, false]) {
    const swapped = swap(text, bars);
    if (swapped.length <= limit) return swapped;
  }
  return text;
}

type Node = Record<string, unknown>;

/** Swaps button and menu emoji, and collects the text blocks, which share one length limit. */
function walkComponents(components: unknown, texts: Node[]): void {
  if (!Array.isArray(components)) return;
  for (const node of components as Node[]) {
    if (!node || typeof node !== "object") continue;
    if (typeof node.content === "string") texts.push(node);
    const emoji = node.emoji as { id?: string; name?: string } | undefined;
    const replacement = emoji && !emoji.id && emoji.name ? custom(emoji.name) : undefined;
    if (replacement) node.emoji = replacement;
    walkComponents(node.components, texts);
    walkComponents(node.options, texts);
    if (node.accessory) walkComponents([node.accessory], texts);
  }
}

/** Swaps the emoji in a built message's panels, buttons and menus, in place. */
function decorateComponents(components: unknown): void {
  if (!ids.size) return;
  const texts: Node[] = [];
  walkComponents(components, texts);
  for (const bars of [true, false]) {
    const swapped = texts.map((node) => swap(node.content as string, bars));
    if (swapped.reduce((length, text) => length + text.length, 0) > COMPONENT_TEXT_LIMIT) continue;
    texts.forEach((node, index) => { node.content = swapped[index]; });
    return;
  }
}

/**
 * The same for the text outside panels: a message's content and embeds. Embed footers and authors cannot show custom
 * emoji, so they keep ordinary ones. Changes `body` itself but replaces its embeds with copies.
 */
function decorateText(body: { content?: unknown; embeds?: unknown }): void {
  if (!ids.size) return;
  if (typeof body.content === "string") body.content = duneText(body.content, CONTENT_LIMIT);
  if (!Array.isArray(body.embeds)) return;
  const text = (value: unknown, limit: number): unknown => typeof value === "string" ? duneText(value, limit) : value;
  body.embeds = (body.embeds as Node[]).map((embed) => ({
    ...embed,
    ...(embed.title === undefined ? {} : { title: text(embed.title, 256) }),
    ...(embed.description === undefined ? {} : { description: text(embed.description, 4_096) }),
    ...(Array.isArray(embed.fields)
      ? { fields: (embed.fields as Node[]).map((field) => ({ ...field, name: text(field.name, 256), value: text(field.value, 1_024) })) }
      : {}),
  }));
}

/**
 * Text with every swappable emoji, ordinary or ours, reduced to one mark. Panels are recognized by their headings,
 * which are written with ordinary emoji but read back from Discord with ours.
 */
const plainMarks = (text: string): string => text.replace(/<a?:dune_\w+:\d+>/gu, "¤").replace(UNICODE, "¤");

const resetDuneEmoji = (): void => ids.clear();

export { decorateComponents, decorateText, duneText, loadDuneEmoji, plainMarks, resetDuneEmoji };
