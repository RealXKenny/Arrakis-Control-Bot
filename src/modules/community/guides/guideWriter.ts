import { createHash } from "node:crypto";

import type { GenerateOptions, ModelRequest } from "../../../infrastructure/ai/LocalLanguageModel";
import type { GuideTopic } from "../../../infrastructure/config/guides";
import type { Guide } from "./guideLibrary";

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

/** Most article text handed to the model; the default 4,096-token context must hold it and the answer. */
const MAX_INPUT = 8_000;
const MAX_OUTPUT_TOKENS = 1_000;
const WRITE_TIMEOUT_MS = 10 * 60_000;
const MIN_WRITE_UP = 400;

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
  const text = decode(
    body
      .replace(/<(script|style|noscript|iframe|svg|nav|form)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<h[12]\b[^>]*>/gi, "\n\n## ")
      .replace(/<h[3-6]\b[^>]*>/gi, "\n\n### ")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/ul|\/ol)\b[^>]*>/gi, "\n")
      .replace(/<t[dh]\b[^>]*>/gi, " | ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const headings = [...text.matchAll(/^#{2,3} (.+)$/gm)].map((match) => match[1]!.trim()).filter((heading) => heading.length > 2);
  return { title, description, text, headings };
}

function system(topic: GuideTopic): string {
  return [
    "You write game guides for a Dune: Awakening Discord community.",
    `Rewrite the guide below as a complete ${topic === "builds" ? "build guide" : topic === "resources" ? "resource farming guide" : topic === "crafting" ? "crafting guide" : topic === "game-tips" ? "set of tips" : "guide"} in your own words, in English.`,
    "Keep every useful fact: locations and regions, steps in order, requirements, enemies, item names, numbers and rewards.",
    "Use Discord Markdown: short ## section headings, numbered steps for anything done in order, and - bullets. No tables, no links, no emoji, no title line.",
    "Only use facts from the guide text. Do not invent locations, numbers or rewards. Do not mention the source website or yourself.",
  ].join(" ");
}

/** A full write-up by the bot's AI model, or null when the model is off, busy or gave too little. */
async function writeWithModel(model: WriterModel | undefined, topic: GuideTopic, article: Article): Promise<string | null> {
  if (!model?.ready || article.text.length < MIN_WRITE_UP) return null;
  const text = article.text.length > MAX_INPUT ? `${article.text.slice(0, MAX_INPUT).replace(/\s+\S*$/, "")}\n...` : article.text;
  const answer = await model.generate(
    { system: system(topic), history: [], message: `Guide title: ${article.title}\n\n${text}` },
    { maxTokens: MAX_OUTPUT_TOKENS, timeoutMs: WRITE_TIMEOUT_MS, maxLength: 12_000, temperature: 0.3 },
  );
  const cleaned = answer?.replace(/^#\s+.*\n+/, "").replace(/https?:\/\/\S+/g, "").trim();
  return cleaned && cleaned.length >= MIN_WRITE_UP ? cleaned : null;
}

/** Without the AI model: what the guide is about and what it covers, with the link to read it in full. */
function outlineWriteUp(article: Article, url: string): string {
  const lines: string[] = [];
  if (article.description) lines.push(article.description);
  const covers = [...new Set(article.headings)].slice(0, 15);
  if (covers.length) lines.push(["## What this guide covers", ...covers.map((heading) => `- ${heading}`)].join("\n"));
  lines.push(`Read the full guide: <${url}>`);
  return lines.join("\n\n");
}

/** The scout's write-up of one web guide, ready for the forum. */
async function writeUpGuide(model: WriterModel | undefined, topic: GuideTopic, url: string, article: Article, fallbackTitle: string, today: string): Promise<Guide> {
  const body = (await writeWithModel(model, topic, article)) ?? outlineWriteUp(article, url);
  const title = (article.title.replace(/\s*[-|–]\s*(Method|Dune Awakening Guides?).*$/i, "").trim() || fallbackTitle).slice(0, 100);
  return {
    topic,
    slug: `web-${createHash("sha256").update(url).digest("hex").slice(0, 16)}`,
    title,
    tags: ["New"],
    sources: [url],
    updated: today,
    body,
  };
}

export { extractArticle, outlineWriteUp, writeUpGuide, writeWithModel };
export type { Article, WriterModel };
