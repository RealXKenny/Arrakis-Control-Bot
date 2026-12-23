/**
 * Guild roles and guild chat channels, the look (pure, no I/O): names in the server's `emoji・Name` style, a
 * gradient per guild picked from its name, and A–Z ordering that only ever moves the bot's own roles and channels.
 *
 * The server's existing roles and channels are named like `🦅・House Atreides` and `💬・general`, grouped under divider
 * roles such as `───・🚩 FACTIONS・───` and categories such as `THE SIETCH`. The bot follows that style so its guild
 * roles and channels sit in their own section without changing anything staff arranged by hand.
 */

/** The separator the server uses between an emoji and a name (U+30FB, the katakana middle dot). */
export const STYLE_SEPARATOR = "・";

/** Discord's limit for role, channel and category names. */
const NAME_LIMIT = 100;

/** Same game guild name in, same key out: used for colours and for A–Z order, so both ignore case and accents. */
function nameKey(name: string): string {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** One line, single spaces, never empty: names from the game can carry line breaks and padding. */
export function cleanGuildName(name: string): string {
  return name.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() || "Guild";
}

/**
 * A guild role's name: `🛡️・Sand Walkers`, `・Sand Walkers` for an empty emoji, or just the guild name for null. Cut to Discord's 100
 * characters by code point, so an emoji or accented letter is never split in half.
 */
export function styledGuildRoleName(guildName: string, emoji: string | null): string {
  const name = cleanGuildName(guildName);
  return [...(emoji === null ? name : `${emoji}${STYLE_SEPARATOR}${name}`)].slice(0, NAME_LIMIT).join("");
}

/**
 * The game guild's name inside a styled role name (`🛡️・Sand Walkers` → `Sand Walkers`). Names saved before roles were
 * styled have no separator and come back unchanged. Only the first separator splits, so a guild whose own name holds
 * one keeps it.
 */
export function plainGuildName(roleName: string, emoji: string | null): string {
  const prefix = [emoji ? `${emoji}${STYLE_SEPARATOR}` : null, STYLE_SEPARATOR].find((mark) => mark && roleName.startsWith(mark));
  return prefix ? roleName.slice(prefix.length) : roleName;
}

/** 32-bit FNV-1a: tiny, stable across Node versions and platforms, and spreads similar names apart. */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(text, "utf8")) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** HSL (hue in degrees, saturation and lightness 0 to 1) to a 0xRRGGBB integer, as Discord stores role colours. */
function hslToInt(hue: number, saturation: number, lightness: number): number {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const h = (((hue % 360) + 360) % 360) / 60;
  const x = chroma * (1 - Math.abs((h % 2) - 1));
  const [r, g, b] = h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0] : h < 3 ? [0, chroma, x] : h < 4 ? [0, x, chroma] : h < 5 ? [x, 0, chroma] : [chroma, 0, x];
  const m = lightness - chroma / 2;
  const channel = (value: number) => Math.round((value + m) * 255);
  return (channel(r) << 16) | (channel(g) << 8) | channel(b);
}

export interface GuildRoleColors {
  primaryColor: number;
  /** Second gradient stop; null on servers without Discord's gradient role colours (Boost Level 2). */
  secondaryColor: number | null;
}

/**
 * A guild's role colours, from its name alone: the same guild gets the same gradient on every pass, restart and
 * shard, and a renamed guild gets a new one. Separate parts of the name's hash pick the hue, the saturation and
 * lightness (within a readable mid range) and the second stop, 30 to 69 degrees further round the wheel in either
 * direction and a little darker, so each gradient reads as one colour family rather than a rainbow. Two guilds can
 * land on a similar hue, but the whole gradient (hue, shade, direction and spread) matching is very unlikely. The
 * result is never 0, which Discord treats as "no colour".
 *
 * @param gradient whether the server has Discord's `ENHANCED_ROLE_COLORS` feature; without it only a solid colour.
 */
export function guildRoleColors(guildName: string, gradient: boolean): GuildRoleColors {
  const hash = fnv1a(nameKey(cleanGuildName(guildName)));
  // A second, independent hash so the shade and spread do not move in step with the hue.
  const shade = fnv1a(`shade:${nameKey(cleanGuildName(guildName))}`);
  const hue = hash % 360;
  const saturation = 0.62 + ((shade & 0xff) / 255) * 0.24;
  const lightness = 0.54 + (((shade >>> 8) & 0xff) / 255) * 0.12;
  const offset = (30 + ((shade >>> 16) % 40)) * ((shade >>> 31) & 1 ? 1 : -1);
  const primaryColor = hslToInt(hue, saturation, lightness) || 1;
  return { primaryColor, secondaryColor: gradient ? hslToInt(hue + offset, Math.min(saturation + 0.06, 1), lightness - 0.13) || 1 : null };
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** A–Z by name (case and accents ignored, "Guild 2" before "Guild 10"), then by ID so the order is always total. */
export function compareGuildNames(a: { name: string; id: string }, b: { name: string; id: string }): number {
  return collator.compare(nameKey(a.name), nameKey(b.name)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** A role or channel as listed top to bottom, with the position value Discord holds for it. */
export interface OrderSlot {
  id: string;
  position: number;
}

/**
 * Puts the bot's own entries in A–Z order and says which positions to send to Discord; an empty list means the order
 * is already right. Works for roles (positions count down the list) and channels (positions count up) alike, because
 * it never invents a position: it reuses the values of the slots that change, in their order.
 *
 * - With an `anchorId` (the divider role) the managed entries go directly below the anchor, as one block.
 * - Without one, or when the anchor is not in the list, they are sorted inside the slots they already hold, so the
 *   block stays wherever staff put it.
 *
 * Only the smallest run of slots that actually changes is sent, so entries above and below it (staff roles, the
 * bot's own role, other categories' channels) keep their positions untouched.
 *
 * @param current every entry in display order, top first.
 * @param managed the bot's entries: ID → name to sort by.
 */
export function planOrder(current: readonly OrderSlot[], managed: ReadonlyMap<string, string>, anchorId: string | null): OrderSlot[] {
  const sorted = current.filter((slot) => managed.has(slot.id)).map((slot) => ({ id: slot.id, name: managed.get(slot.id)! })).sort(compareGuildNames).map((entry) => entry.id);
  let order: string[];
  const rest = current.filter((slot) => !managed.has(slot.id)).map((slot) => slot.id);
  const anchorAt = anchorId ? rest.indexOf(anchorId) : -1;
  if (anchorAt >= 0) {
    order = [...rest.slice(0, anchorAt + 1), ...sorted, ...rest.slice(anchorAt + 1)];
  } else {
    let next = 0;
    order = current.map((slot) => (managed.has(slot.id) ? sorted[next++]! : slot.id));
  }
  let first = 0;
  while (first < order.length && order[first] === current[first]!.id) first += 1;
  if (first === order.length) return [];
  let last = order.length - 1;
  while (order[last] === current[last]!.id) last -= 1;
  const positions = current.slice(first, last + 1).map((slot) => slot.position);
  return order.slice(first, last + 1).map((id, index) => ({ id, position: positions[index]! }));
}
