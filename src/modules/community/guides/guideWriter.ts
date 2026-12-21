import { createHash } from "node:crypto";

import type { GenerateOptions, ModelRequest } from "../../../infrastructure/ai/LocalLanguageModel.js";
import type { GuideTopic } from "../../../infrastructure/config/guides.js";
import type { Guide } from "./guideLibrary.js";
import { stripToFixpoint } from "../../../shared/text/stripToFixpoint.js";

/** What the scout needs from the chatbot's model. */
interface WriterModel {
  readonly ready: boolean;
  generate(request: ModelRequest, options?: GenerateOptions): Promise<string | null>;
}

interface Article {
  title: string;
  description: string;
  /** Plain text with `##` headings and `-` list items, as the page shows it. */
  text: string;
  headings: string[];
}

/**
 * The guide is written one part at a time: each part of the page (a few sections, at most this many characters) is
 * one request, so every request and its answer fit the model's default 4,096-token context and nothing is cut off.
 */
const MAX_PART_INPUT = 2_400;
/** Most parts per guide; a longer page keeps its first sections (the rest are usually comments and related links). */
const MAX_PARTS = 6;
const MAX_PART_TOKENS = 700;
const PART_TIMEOUT_MS = 5 * 60_000;
/** A part shorter than this is the model giving up, not a written section. */
const MIN_PART = 120;
/** Shortest page worth writing a guide from, and shortest finished guide. */
const MIN_ARTICLE = 400;
const MIN_WRITE_UP = 600;
/** Pages whose own text is mostly the "Quick links" table of contents and video embeds. */
const BOILERPLATE = /^(video guide|quick links:?|table of contents|contents|comments?|related guides?|more guides?|share this.*)$/i;

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: "\"", ldquo: "\"", ndash: "-", mdash: "-", hellip: "..." };

function decode(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

function metaContent(html: string, name: string): string {
  const tag = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*>`, "i").exec(html)?.[0] ?? "";
  return decode(/content=["']([^"']*)["']/i.exec(tag)?.[1] ?? "").trim();
}

/** The readable part of a guide page: the article body, or the whole page body when there is no `<article>`. */
function extractArticle(html: string): Article {
  const title = metaContent(html, "og:title") || decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "").trim();
  const description = metaContent(html, "og:description") || metaContent(html, "description");
  const start = html.search(/<article\b/i);
  const end = start >= 0 ? html.indexOf("</article>", start) : -1;
  const body = start >= 0 && end > start ? html.slice(start, end) : (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html);
  const withoutDangerousElements = stripToFixpoint(body, /<(script|style|noscript|iframe|svg|nav|form)\b[\s\S]*?<\/\1>/gi);
  const formatted = withoutDangerousElements
    .replace(/<h[12]\b[^>]*>/gi, "\n\n## ")
    .replace(/<h[3-6]\b[^>]*>/gi, "\n\n### ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/ul|\/ol)\b[^>]*>/gi, "\n")
    .replace(/<t[dh]\b[^>]*>/gi, " | ");
  const sanitized = stripToFixpoint(formatted, /<[^>]+>/g);
  const text = decode(sanitized)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const headings = [...text.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1]!.trim()).filter((heading) => heading.length > 2);
  return { title, description, text, headings };
}

const KINDS: Readonly<Record<GuideTopic, string>> = { builds: "build guide", resources: "resource farming guide", crafting: "crafting guide", "game-tips": "set of tips", guides: "guide", "how-to": "guide" };

/** How the bot's own written guides look; the model copies this layout. */
const STYLE_EXAMPLE = [
  "## How to unlock",
  "1. Reach **Faction Level 5** with Atreides or Harkonnen (start at the **Anvil**).",
  "2. Talk to **Thufir Hawat** in Arrakeen for the **House Operator** title.",
  "",
  "## Earning XP",
  "- Each **Landsraad Mission** gives XP for one track.",
  "- **Slow Resistance** +5% at levels 5, 23 and 50 (2/10/20 Spice): +15% total.",
].join("\n");

function system(topic: GuideTopic, first: boolean): string {
  return [
    "You write game guides for a Dune: Awakening Discord community.",
    `Rewrite the part of a ${KINDS[topic]} below in your own words, in English, as a finished section of the guide (not a summary of it).`,
    "Keep every useful fact: item, weapon, augment, skill and enemy names, locations, steps in order, requirements, numbers, levels, percentages and rewards.",
    "Layout, in Discord Markdown: a ## heading for each section (keep the page's section names), numbered steps (1. 2. 3.) for anything done in order, - bullets for everything else, one fact per bullet, **bold** for names of items, skills, places, enemies and key numbers.",
    "Keep sentences short. No tables, links, emoji, title line or closing remarks.",
    first ? "Start with one or two plain sentences saying what the guide is for, then the sections." : "Start straight with the first ## section heading.",
    "Only use facts from the text. Do not invent locations, numbers or rewards. Leave out videos, images, comments, links to other guides, the website and its authors.",
    `Example of the layout:\n${STYLE_EXAMPLE}`,
  ].join(" ");
}

/** The page's sections, without the table of contents and the video and comment sections that have no guide text. */
function articleSections(article: Article): string[] {
  const sections: string[] = [];
  for (const section of article.text.split(/\n(?=#{2,3} )/)) {
    const heading = /^#{2,3} (.+)$/m.exec(section)?.[1]?.trim() ?? "";
    const body = section.replace(/^#{2,3} .+$/m, "").trim();
    if (BOILERPLATE.test(heading) && body.length < 300) continue;
    // The intro's "Quick Links" list repeats the headings; the sections themselves follow.
    const cleaned = section.replace(/Quick Links:?\n(?:\s*- .+\n?)+/i, "").trim();
    if (cleaned.replace(/^#{2,3} .+$/gm, "").trim().length >= 40) sections.push(cleaned);
  }
  return sections;
}

/** The start of a long text, cut at the last line or sentence end before the limit. */
function cutAtBoundary(text: string, limit: number): string {
  const head = text.slice(0, limit);
  const end = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(". ") + 1);
  return (end > limit / 2 ? head.slice(0, end) : head).trim();
}

/** Sections grouped into parts of at most MAX_PART_INPUT characters (a longer section is a part on its own, cut at a line or sentence). */
function articleParts(article: Article): string[] {
  const parts: string[] = [];
  let current = "";
  for (const section of articleSections(article)) {
    const text = section.length > MAX_PART_INPUT ? cutAtBoundary(section, MAX_PART_INPUT) : section;
    if (current && current.length + text.length + 2 > MAX_PART_INPUT) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${text}` : text;
  }
  if (current) parts.push(current);
  return parts.slice(0, MAX_PARTS);
}

function cleanPart(answer: string | null): string {
  return (answer ?? "")
    .replace(/^#\s+.*\n+/, "")
    .replace(/\[([^\]\n]+)\]\([^)\s]*\)/g, "$1")
    .replace(/<?https?:\/\/\S+/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Whether a write-up reads like a guide: sections with lists, not one paragraph or a table of contents. */
function isFullGuide(text: string): boolean {
  return text.length >= MIN_WRITE_UP && /^#{2,3} /m.test(text) && /^(\d+\.|-) /m.test(text) && !/^## What this guide covers/m.test(text);
}

/**
 * A full write-up by the bot's AI model, written part by part, or null when the model is off or busy, the page is
 * too short, or any part came back empty (a guide with a section missing is never posted).
 */
async function writeWithModel(model: WriterModel | undefined, topic: GuideTopic, article: Article): Promise<string | null> {
  if (!model?.ready || article.text.length < MIN_ARTICLE) return null;
  const parts = articleParts(article);
  if (!parts.length) return null;
  const written: string[] = [];
  for (const [index, part] of parts.entries()) {
    const answer = await model.generate(
      { system: system(topic, index === 0), history: [], message: `Guide title: ${article.title}\nPart ${index + 1} of ${parts.length}:\n\n${part}` },
      { maxTokens: MAX_PART_TOKENS, timeoutMs: PART_TIMEOUT_MS, maxLength: 6_000, temperature: 0.3 },
    );
    const cleaned = cleanPart(answer);
    if (cleaned.length < MIN_PART) return null;
    written.push(cleaned);
  }
  const body = written.join("\n\n");
  return isFullGuide(body) ? body : null;
}

/**
 * The scout's write-up of one web guide, ready for the forum, or null when no full guide could be written. The
 * scout never posts a table of contents with a link: a guide is written in full or not posted.
 */
async function writeUpGuide(model: WriterModel | undefined, topic: GuideTopic, url: string, article: Article, fallbackTitle: string, today: string): Promise<Guide | null> {
  const body = await writeWithModel(model, topic, article);
  if (!body) return null;
  const title = (article.title.replace(/\s*[-|–]\s*(Method|Dune Awakening Guides?).*$/i, "").trim() || fallbackTitle).slice(0, 100);
  return {
    topic,
    slug: webGuideSlug(url),
    title,
    tags: ["New"],
    sources: [url],
    updated: today,
    body,
  };
}

/** The post identity of the scout's write-up of a page. */
function webGuideSlug(url: string): string {
  return `web-${createHash("sha256").update(url).digest("hex").slice(0, 16)}`;
}

/** The link-only posts older releases made when no AI model was there to write the guide. */
function isOutlineStub(content: string): boolean {
  return /^## What this guide covers/m.test(content) && /Read the full guide: </.test(content);
}

export { articleParts, extractArticle, isFullGuide, isOutlineStub, webGuideSlug, writeUpGuide, writeWithModel };
export type { Article, WriterModel };
