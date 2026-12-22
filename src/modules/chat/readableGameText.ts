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
 * - Custom emoji become `:name:`; slash command mentions become `/name`; Discord timestamps become a New York date and time.
 * - Links become their host, plus the path when it is short (`discord.gg/dune`, `youtube.com/…`); masked links keep
 *   their text with the host in brackets. The game cannot open links, and long query strings would crowd out the words.
 * - Bold, underline, strikethrough and spoiler markers, headings, subtext and quote markers are dropped.
 * - Attachments and stickers the message carries are named at the end (`[image]`, `[sticker: Shai-Hulud]`), so a
 *   picture with no text still says something in game. Pictures from Discord (#138) only ever become such a note: the
 *   game receives no image data and no attachment URL. Repeats are counted (`[3 images]`), GIFs and spoilers are named
 *   (`[GIF]`, `[spoiler image]`), and an attachment without a content type is named by its file extension.
 * - A bare link to a picture or GIF (Tenor, Giphy, or a URL ending in an image extension, such as a Discord CDN link)
 *   becomes `[GIF]` or `[image]` where it stood, because game chat cannot show it and the shortened host says nothing.
 * - Control characters and line breaks become spaces, and runs of spaces collapse to one.
 */
import { easternStamp } from "../../shared/time/eastern.js";

export interface ReadableLookups {
  member(id: string): string | undefined;
  channel(id: string): string | undefined;
  role(id: string): string | undefined;
}

/** What the relay needs to know about one attachment; never its URL or data. */
export interface ReadableAttachment {
  /** `image/png`, `video/mp4`, …; null when Discord gave none. */
  contentType: string | null;
  /** The file name, used for the extension when there is no content type. */
  name?: string | null;
  /** Discord's spoiler flag (a `SPOILER_` file name). */
  spoiler?: boolean;
}

export interface ReadableExtras {
  /** The attachments, or only their content types (null when Discord gave none). */
  attachments?: readonly (string | null | ReadableAttachment)[];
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

/** `<t:1765949400:R>` → `2026-12-17 00:30 ET`; a style letter changes nothing because game chat has no locale. */
function timestamp(seconds: string): string {
  const ms = Number(seconds) * 1000;
  if (!Number.isSafeInteger(ms)) return "";
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? "" : easternStamp(date.getTime());
}

type MediaKind = "image" | "GIF" | "video" | "audio" | "file";

const MEDIA_ORDER: readonly MediaKind[] = ["image", "GIF", "video", "audio", "file"];
const PLURAL: Record<MediaKind, string> = { image: "images", GIF: "GIFs", video: "videos", audio: "audio clips", file: "files" };
const EXTENSION_KIND: Record<string, MediaKind> = {
  png: "image", jpg: "image", jpeg: "image", webp: "image", avif: "image", bmp: "image", heic: "image", gif: "GIF",
  mp4: "video", mov: "video", webm: "video", mkv: "video", mp3: "audio", ogg: "audio", wav: "audio", m4a: "audio", flac: "audio",
};

function extensionKind(name: string | null | undefined): MediaKind | undefined {
  const extension = /\.([a-z0-9]{2,5})$/i.exec(name ?? "")?.[1]?.toLowerCase();
  return extension ? EXTENSION_KIND[extension] : undefined;
}

function attachmentKind(attachment: string | null | ReadableAttachment): { kind: MediaKind; spoiler: boolean } {
  const item = typeof attachment === "object" && attachment !== null ? attachment : { contentType: attachment };
  const type = item.contentType?.toLowerCase() ?? "";
  const major = type.split("/")[0];
  const kind: MediaKind =
    type === "image/gif" ? "GIF"
    : major === "image" ? "image"
    : major === "video" ? "video"
    : major === "audio" ? "audio"
    : type ? "file"
    : extensionKind(item.name) ?? "file";
  return { kind, spoiler: Boolean(item.spoiler) };
}

/** `[image]`, `[3 images]`, `[spoiler GIF]`, `[2 spoiler files]`: one note per kind, in a fixed order. */
function mediaNotes(attachments: readonly (string | null | ReadableAttachment)[]): string[] {
  const counts = new Map<string, number>();
  for (const attachment of attachments) {
    const { kind, spoiler } = attachmentKind(attachment);
    const key = `${spoiler ? "1" : "0"}${kind}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const notes: string[] = [];
  for (const spoiler of [false, true]) {
    for (const kind of MEDIA_ORDER) {
      const count = counts.get(`${spoiler ? "1" : "0"}${kind}`) ?? 0;
      if (!count) continue;
      const prefix = spoiler ? "spoiler " : "";
      notes.push(count === 1 ? `[${prefix}${kind}]` : `[${count} ${prefix}${PLURAL[kind]}]`);
    }
  }
  return notes;
}

/** Hosts whose links are always a GIF picker result. */
const GIF_HOSTS = new Set(["tenor.com", "giphy.com", "media.giphy.com", "media.tenor.com", "c.tenor.com"]);

/** `[GIF]` or `[image]` for a link to a picture, else undefined. */
function pictureLinkNote(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  if (GIF_HOSTS.has(host) || /(^|\.)giphy\.com$/.test(host)) return "[GIF]";
  const kind = extensionKind(url.pathname);
  return kind === "GIF" ? "[GIF]" : kind === "image" ? "[image]" : undefined;
}

function extrasText(extras: ReadableExtras): string {
  const parts = mediaNotes(extras.attachments ?? []);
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
  // Bare links only: a link in <…> has its preview turned off in Discord, so it stays a link (#138).
  text = text.replace(/https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g, (url) => pictureLinkNote(url) ?? shortLink(url));
  // Line markup: headings, subtext and quotes at the start of a line.
  text = text.replace(/^[ \t]*(?:#{1,3} |-# |>>> |> )/gm, "");
  text = text.replace(/\*\*|__|~~|\|\|/g, "");
  text = [...text].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("");
  const words = text.replace(/\s+/g, " ").trim();
  const extra = extrasText(extras);
  return [words, extra].filter(Boolean).join(" ");
}
