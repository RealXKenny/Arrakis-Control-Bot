import { readFileSync } from "node:fs";
import path from "node:path";
import type { KnowledgeEntry } from "./chatbotKnowledge.js";
import { isRecord } from "../../../shared/validation/isRecord.js";

/**
 * The bundled snapshot of the Dune: Awakening wiki (data/game-knowledge/awakening-wiki.json,
 * rebuilt with `node scripts/build-game-wiki-snapshot.mjs`): the opening text of every wiki
 * article, so game questions find an answer from memory even when the live wiki search misses,
 * is slow, or is down. The file is bundled data, but it is still checked shape by shape.
 */

const SNAPSHOT_FILE = path.resolve(process.cwd(), "data", "game-knowledge", "awakening-wiki.json");
const MAX_PAGES = 5_000;
const MAX_TEXT = 1_000;
const MAX_DETAIL = 2_500;

interface WikiPage {
  title: string;
  text: string;
  /** More of the article, for the AI model to read. */
  detail?: string;
  aliases?: string[];
}

/** Knowledge entries for every snapshot page, or none when the file is missing or unreadable. */
function gameWikiEntries(file = SNAPSHOT_FILE): KnowledgeEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return [];
  }
  return wikiPages(raw).map((page) => ({
    id: `wiki:${page.title}`,
    source: "wiki" as const,
    title: page.title,
    answer: page.text,
    ...(page.detail ? { detail: page.detail } : {}),
    keywords: `${(page.aliases ?? []).join(" ")} dune awakening`,
  }));
}

function wikiPages(raw: unknown): WikiPage[] {
  if (!isRecord(raw) || !Array.isArray(raw.pages)) return [];
  const seen = new Set<string>();
  const pages: WikiPage[] = [];
  for (const value of raw.pages.slice(0, MAX_PAGES)) {
    if (!isRecord(value) || typeof value.title !== "string" || typeof value.text !== "string") continue;
    const title = value.title.trim().slice(0, 200);
    const text = value.text.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
    if (!title || text.length < 20 || seen.has(title)) continue;
    seen.add(title);
    const aliases = Array.isArray(value.aliases) ? value.aliases.filter((alias): alias is string => typeof alias === "string").map((alias) => alias.slice(0, 120)).slice(0, 12) : [];
    const detail = typeof value.detail === "string" ? value.detail.replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL) : "";
    pages.push({ title, text, ...(detail ? { detail } : {}), ...(aliases.length ? { aliases } : {}) });
  }
  return pages;
}

export { gameWikiEntries, wikiPages };
export type { WikiPage };
