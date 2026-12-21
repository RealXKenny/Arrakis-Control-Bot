import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { GuideLinks, GuideTopic } from "../../../infrastructure/config/guides.js";

/**
 * The written guides the bot posts in its guide forums. Each guide is one Markdown file in
 * `data/forum-guides/<topic>/`, posted as one forum post in that topic's forum. Files are posted in
 * file-name order, so a number in front of the name (`01-...`) sets the order of new posts.
 *
 * A file starts with a small header:
 *
 * ```
 * ---
 * title: "Trials of Aql: every location and reward"
 * tags: Quests, Hagga Basin
 * source:
 *   - https://example.com/guide-one
 *   - https://example.com/guide-two
 * updated: 2026-12-06
 * pinned: yes
 * ---
 * ```
 *
 * The header is plain YAML (a title with `: ` in it is quoted, several sources are a list), so editors and the
 * documentation site read it too. The older form with one `source:` line per link still loads.
 */
interface Guide {
  topic: GuideTopic;
  /** File name without `.md` and without the ordering number; the guide's lasting identity. */
  slug: string;
  title: string;
  tags: readonly string[];
  sources: readonly string[];
  updated?: string;
  /** Pin the post at the top of its forum when it is made (`pinned: yes`). */
  pinned?: boolean;
  body: string;
}

const GUIDES_DIRECTORY = path.resolve(process.cwd(), "data", "forum-guides");
/** Discord allows 2,000 characters per message; the rest is room for safety. */
const MESSAGE_LIMIT = 1_900;
/** A heading after this much text starts a new message, so sections are not cut in the middle. */
const SOFT_BREAK = 1_100;
const TITLE_LIMIT = 100;
const MAX_POST_TAGS = 5;

async function loadGuides(topic: GuideTopic, directory = GUIDES_DIRECTORY): Promise<Guide[]> {
  let files: string[];
  try {
    files = (await readdir(path.join(directory, topic))).filter((file) => file.endsWith(".md")).sort();
  } catch (error: unknown) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
  const guides: Guide[] = [];
  for (const file of files) guides.push(parseGuide(topic, file, await readFile(path.join(directory, topic, file), "utf8")));
  return guides;
}

/** A YAML scalar written in double or single quotes, as plain text. */
function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

function parseGuide(topic: GuideTopic, file: string, text: string): Guide {
  const slug = file.replace(/\.md$/, "").replace(/^\d+[-_]/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`Guide ${topic}/${file} has no --- header.`);
  const header = new Map<string, string[]>();
  let listKey: string | null = null;
  for (const line of match[1]!.split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) {
      header.set(listKey, [...(header.get(listKey) ?? []), unquote(item[1]!.trim())]);
      continue;
    }
    const field = /^([a-z]+):\s*(.*)$/i.exec(line.trim());
    if (!field) continue;
    const key = field[1]!.toLowerCase();
    const value = field[2]!.trim();
    listKey = value ? null : key;
    if (value) header.set(key, [...(header.get(key) ?? []), unquote(value)]);
  }
  const title = header.get("title")?.[0];
  if (!title) throw new Error(`Guide ${topic}/${file} has no title.`);
  const body = match[2]!.trim();
  if (!body) throw new Error(`Guide ${topic}/${file} is empty.`);
  const sources = (header.get("source") ?? []).flatMap((value) => value.split(/\s+/)).filter(Boolean);
  for (const source of sources) if (!/^https:\/\/[^\s<>]+$/.test(source)) throw new Error(`Guide ${topic}/${file} has a source that is not an https link: ${source}`);
  return {
    topic,
    slug,
    title: title.slice(0, TITLE_LIMIT),
    tags: (header.get("tags")?.[0] ?? "").split(",").map((tag) => tag.trim()).filter(Boolean).slice(0, MAX_POST_TAGS),
    sources,
    ...(header.get("updated")?.[0] ? { updated: header.get("updated")![0] } : {}),
    ...(/^(yes|true|on)$/i.test(header.get("pinned")?.[0] ?? "") ? { pinned: true } : {}),
    body,
  };
}

/** The game guide topics (every topic but the how-to guides about the bot and the dashboard). */
const GAME_TOPICS: readonly GuideTopic[] = ["guides", "game-tips", "builds", "crafting", "resources"];

/** A web address in the form used to compare sources: no scheme, `www.`, query, fragment or trailing slash. */
function normalizeSource(url: string): string {
  return url.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[#?].*$/, "").replace(/\/$/, "");
}

/** Every page a written game guide is based on (normalized), with the guide that cites it. */
async function writtenGuideSources(directory = GUIDES_DIRECTORY): Promise<Map<string, Guide>> {
  const sources = new Map<string, Guide>();
  for (const topic of GAME_TOPICS) for (const guide of await loadGuides(topic, directory)) for (const url of guide.sources) if (!sources.has(normalizeSource(url))) sources.set(normalizeSource(url), guide);
  return sources;
}

/**
 * Fills in the server-specific parts of a guide, so the same file works on any server:
 * - `[text]({dashboard}/path)` becomes a link to that dashboard page, or just `text` when `DASHBOARD_URL` isn't set;
 *   a bare `{dashboard}` becomes the dashboard's address, or "the dashboard".
 * - `{#SETTING|text}` becomes a mention of the channel in that `*_CHANNEL_ID` setting, or `text` when it isn't set.
 */
function fillGuideLinks<T extends Pick<Guide, "title" | "body">>(guide: T, links: GuideLinks): T {
  const fill = (text: string) =>
    text
      .replace(/\[([^\]\n]+)\]\(\{dashboard\}([^)\s]*)\)/g, (_match, label: string, path: string) => (links.dashboardUrl ? `[${label}](<${links.dashboardUrl}${path}>)` : label))
      .replace(/\{dashboard\}/g, () => links.dashboardUrl ?? "the dashboard")
      .replace(/\{#([A-Z0-9_]+)\|([^}\n]*)\}/g, (_match, setting: string, fallback: string) => {
        const id = links.channels[setting];
        return id ? `<#${id}>` : fallback;
      });
  return { ...guide, title: fill(guide.title).slice(0, TITLE_LIMIT), body: fill(guide.body) };
}

interface MessageOptions {
  /** Credit the guide's sources in the footer (`GUIDE_SOURCES`, on by default). */
  sources?: boolean;
}

/** The guide as Discord messages: the post's first message, then the rest, each within Discord's limit. */
function guideMessages(guide: Pick<Guide, "body" | "sources" | "updated">, options: MessageOptions = {}): string[] {
  const messages = splitMarkdown(guide.body);
  const footer = guideFooter(options.sources === false ? { ...guide, sources: [] } : guide);
  if (!footer) return messages;
  const last = messages[messages.length - 1]!;
  if (last.length + footer.length + 2 <= MESSAGE_LIMIT) messages[messages.length - 1] = `${last}\n\n${footer}`;
  else messages.push(footer);
  return messages;
}

function guideFooter(guide: Pick<Guide, "sources" | "updated">): string {
  const links = guide.sources.map((url) => `[${sourceName(url)}](<${url}>)`);
  const parts = [links.length ? `Sources: ${[...new Set(links)].join(" · ")}` : "", guide.updated ? `Updated ${guide.updated}` : ""].filter(Boolean);
  return parts.length ? `-# ${parts.join(" · ")}` : "";
}

function sourceName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Splits Markdown into messages at blank lines, preferring to break before a heading. */
function splitMarkdown(text: string, limit = MESSAGE_LIMIT): string[] {
  const blocks = text.split(/\n\s*\n/).map((block) => block.trimEnd()).filter((block) => block.trim());
  const messages: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) messages.push(current.trim());
    current = "";
  };
  for (const block of blocks.flatMap((block) => (block.length > limit ? splitLong(block, limit) : [block]))) {
    const heading = /^#{1,3}\s/.test(block);
    if (current && (current.length + block.length + 2 > limit || (heading && current.length >= SOFT_BREAK))) flush();
    current = current ? `${current}\n\n${block}` : block;
  }
  flush();
  return messages.length ? messages : [""];
}

function splitLong(block: string, limit: number): string[] {
  const parts: string[] = [];
  let current = "";
  for (const line of block.split("\n")) {
    for (const piece of line.length > limit ? line.match(new RegExp(`[\\s\\S]{1,${limit}}`, "g")) ?? [] : [line]) {
      if (current && current.length + piece.length + 1 > limit) {
        parts.push(current);
        current = "";
      }
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Changes whenever anything Discord shows for the guide changes. */
function guideHash(guide: Pick<Guide, "title" | "tags" | "body" | "sources" | "updated">, options: MessageOptions = {}): string {
  return createHash("sha256").update(JSON.stringify([guide.title, guide.tags, guideMessages(guide, options)])).digest("hex").slice(0, 32);
}

export { GAME_TOPICS, GUIDES_DIRECTORY, MESSAGE_LIMIT, fillGuideLinks, guideFooter, guideHash, guideMessages, loadGuides, normalizeSource, parseGuide, splitMarkdown, writtenGuideSources };
export type { Guide, MessageOptions };
