/**
 * Turns a Discord message into text that reads well in game chat (#82). Game chat shows plain text only, so Discord's
 * markup would otherwise arrive as raw IDs and symbols (`<@123456789012345678>`, `<:sandworm:987…>`, `**bold**`).
 *
 * Pure: names come in through `ReadableLookups`, so every rule is unit-tested without Discord. The result is one line;
 * the caller still adds the `[Discord] Name: ` prefix and enforces the length limit.
 *
 * Rules, in order:
 * - Code blocks and inline code keep their text without the backticks.
 * - Mentions become the current display name (`@Chani`), channel name (`#general`) or role name (`@Fremen`); an ID the
 *   bot cannot resolve becomes `@member`, `#channel` or `@role`, never a bare number. `@everyone`/`@here` stay as written.
 * - Custom emoji become `:name:`; slash command mentions become `/name`; Discord timestamps become a UTC date and time.
 * - Links become their host, plus the path when it is short (`discord.gg/dune`, `youtube.com/…`); masked links keep
 *   their text with the host in brackets. The game cannot open links, and long query strings would crowd out the words.
 * - Bold, underline, strikethrough and spoiler markers, headings, subtext and quote markers are dropped.
 * - Attachments and stickers the message carries are named at the end (`[image]`, `[sticker: Shai-Hulud]`), so a
 *   picture with no text still says something in game.
 * - Control characters and line breaks become spaces, and runs of spaces collapse to one.
 */
export interface ReadableLookups {
  member(id: string): string | undefined;
  channel(id: string): string | undefined;
  role(id: string): string | undefined;
}

export interface ReadableExtras {
  /** Content types of the attachments (`image/png`, `video/mp4`, …); null when Discord gave none. */
  attachments?: readonly (string | null)[];
  stickers?: readonly string[];
}

/** Longest `host/path` kept whole; anything longer becomes `host/…`. */
const SHORT_LINK = 32;
/** A name shown in game: control characters out, trimmed and kept short. */
const NAME_LIMIT = 64;

function plainName(value: string): string {
  return [...value].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("").replace(/\s+/g, " ").trim().slice(0, NAME_LIMIT);
}

/** `https://www.youtube.com/watch?v=x` → `youtube.com/…`; `https://discord.gg/dune` → `discord.gg/dune`. */
export function shortLink(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return raw;
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  const path = url.pathname.replace(/\/+$/, "");
  if (!path && !url.search) return host;
  const whole = `${host}${path}`;
  return !url.search && whole.length <= SHORT_LINK ? whole : `${host}/…`;
}

/** `<t:1765949400:R>` → `2026-12-17 05:30 UTC`; a style letter changes nothing because game chat has no locale. */
function timestamp(seconds: string): string {
  const ms = Number(seconds) * 1000;
  if (!Number.isSafeInteger(ms)) return "";
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? "" : `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function extrasText(extras: ReadableExtras): string {
  const parts: string[] = [];
  for (const type of extras.attachments ?? []) {
    const kind = type?.split("/")[0];
    parts.push(kind === "image" ? "[image]" : kind === "video" ? "[video]" : kind === "audio" ? "[audio]" : "[file]");
  }
  for (const sticker of extras.stickers ?? []) {
    const name = plainName(sticker);
    parts.push(name ? `[sticker: ${name}]` : "[sticker]");
  }
  return parts.join(" ");
}

export function readableForGame(content: string, lookups: ReadableLookups, extras: ReadableExtras = {}): string {
  let text = content;
  // Code first, so markup inside it is not rewritten: ```lang\ncode``` and `code` keep only their text.
  text = text.replace(/```(?:[\w+-]*\n)?([\s\S]*?)```/g, (_match, code: string) => ` ${code} `);
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/<@!?(\d{15,25})>/g, (_match, id: string) => `@${plainName(lookups.member(id) ?? "") || "member"}`);
  text = text.replace(/<@&(\d{15,25})>/g, (_match, id: string) => `@${plainName(lookups.role(id) ?? "") || "role"}`);
  text = text.replace(/<#(\d{15,25})>/g, (_match, id: string) => `#${plainName(lookups.channel(id) ?? "") || "channel"}`);
  text = text.replace(/<a?:(\w{2,32}):\d{15,25}>/g, ":$1:");
  text = text.replace(/<\/([\w-]{1,32}(?: [\w-]{1,32}){0,2}):\d{15,25}>/g, "/$1");
  text = text.replace(/<t:(-?\d{1,13})(?::[tTdDfFR])?>/g, (_match, seconds: string) => timestamp(seconds));
  // Masked links: [text](url) keeps the words and names where they lead.
  text = text.replace(/\[([^\]\n]{1,200})\]\(<?(https?:\/\/[^\s)>]+)>?\)/g, (_match, label: string, url: string) => `${label} (${shortLink(url)})`);
  text = text.replace(/<(https?:\/\/[^\s>]+)>/g, (_match, url: string) => shortLink(url));
  text = text.replace(/https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g, (url) => shortLink(url));
  // Line markup: headings, subtext and quotes at the start of a line.
  text = text.replace(/^[ \t]*(?:#{1,3} |-# |>>> |> )/gm, "");
  text = text.replace(/\*\*|__|~~|\|\|/g, "");
  text = [...text].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("");
  const words = text.replace(/\s+/g, " ").trim();
  const extra = extrasText(extras);
  return [words, extra].filter(Boolean).join(" ");
}
