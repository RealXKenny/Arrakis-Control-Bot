#!/usr/bin/env node
/**
 * Builds data/game-knowledge/awakening-wiki.json: the opening text of every article on the
 * Dune: Awakening wiki (https://awakening.wiki), so the chatbot can answer game questions from
 * memory even when the wiki is slow, down or its search misses. Run it again after a big game
 * update: `node scripts/build-game-wiki-snapshot.mjs`.
 *
 * Wiki text is CC BY-NC-SA 4.0 (see data/game-knowledge/README.md). Requests are sequential
 * with a pause between them, so the wiki isn't hammered.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const WIKI = "https://awakening.wiki";
const OUTPUT = path.resolve(process.cwd(), "data", "game-knowledge", "awakening-wiki.json");
const USER_AGENT = "ArrakisControlBot/2 (game knowledge snapshot; github.com/RealXKenny/Arrakis-Control-Bot)";
const MAX_TEXT = 700;
/** The longer text the AI model reads: the whole article, up to this length. */
const MAX_DETAIL = 2_500;
const PAUSE_MS = 400;
/** Pages that are wiki housekeeping, not game knowledge. */
const SKIP_TITLE = /^(Main Page|Sandbox|Test|Template|Changelog|Community|Wiki )|\/(doc|sandbox|testcases)$/i;


async function api(values) {
  const url = `${WIKI}/api.php?${new globalThis.URLSearchParams({ format: "json", formatversion: "2", ...values })}`;
  for (let attempt = 1; ; attempt += 1) {
    const response = await globalThis.fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
    if (response.ok) return response.json();
    if (attempt >= 4) throw new Error(`${response.status} for ${url}`);
    await sleep(2_000 * attempt);
  }
}

function clean(extract, max = MAX_TEXT) {
  // Some pages leave template names in the extract (repeating the lead before them) and unfilled [PLACEHOLDERS].
  const hatnote = extract.lastIndexOf("Template:Hatnote");
  if (hatnote >= 0) extract = extract.slice(hatnote + "Template:Hatnote".length);
  extract = extract.replace(/Template:[\w-]+/g, "").replace(/[^.!?\n]*\[[A-Z_ ]{3,}\][^.!?\n]*[.!?]?/g, "");
  const lines = extract.split("\n").map((line) => line.trim()).filter((line) => line && !/^=+.*=+$/.test(line) && !/^\[\[File:/i.test(line) && !/^File:/i.test(line));
  // Many game pages open with an in-game flavour quote; the facts come after it.
  if (lines.length > 1 && /^["“].*["”]$/.test(lines[0])) lines.shift();
  let text = lines.join(" ").replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").trim();
  if (text.length > max) text = `${text.slice(0, max).replace(/\s+\S*$/, "")}…`;
  return text;
}

// Short names people type (Chapter 2, DD) point at the article they redirect to.
process.stdout.write("Reading redirects\n");
const aliases = new Map();
let cursor = {};
for (;;) {
  const value = await api({ action: "query", generator: "allpages", gapnamespace: "0", gapfilterredir: "redirects", gaplimit: "500", redirects: "1", ...cursor });
  for (const redirect of value.query?.redirects ?? []) {
    const list = aliases.get(redirect.to) ?? [];
    list.push(redirect.from);
    aliases.set(redirect.to, list);
  }
  if (!value.continue) break;
  cursor = value.continue;
  await sleep(PAUSE_MS);
}

/** The wiki is slow per request, so a few alphabet ranges are read side by side (each one sequential). */
const RANGES = [["", "D"], ["D", "J"], ["J", "P"], ["P", "T"], ["T", ""]];
const pages = [];
async function readRange([from, to]) {
  let cursor = from ? { gapfrom: from } : {};
  for (;;) {
    const value = await api({
      action: "query", generator: "allpages", gapnamespace: "0", gapfilterredir: "nonredirects", gaplimit: "20",
      prop: "extracts", exintro: "1", explaintext: "1", exlimit: "20", ...(to ? { gapto: to } : {}), ...cursor,
    });
    for (const page of value.query?.pages ?? []) {
      if (typeof page.extract !== "string" || SKIP_TITLE.test(page.title) || (to && page.title >= to)) continue;
      const text = clean(page.extract);
      if (text.length >= 60) pages.push({ title: page.title, text });
    }
    process.stdout.write(`\r${pages.length} pages`);
    if (!value.continue) return;
    cursor = value.continue;
    await sleep(PAUSE_MS);
  }
}
await Promise.all(RANGES.map(readRange));
const unique = [...new Map(pages.map((page) => [page.title, page])).values()];
pages.length = 0;
pages.push(...unique);

pages.sort((left, right) => left.title.localeCompare(right.title));

// The wiki returns whole articles one at a time, so this pass is the slow one. A page that fails keeps its opening text.
process.stdout.write("\nReading whole articles\n");
let next = 0;
let failed = 0;
async function readDetails() {
  while (next < pages.length) {
    const page = pages[next++];
    try {
      const value = await api({ action: "query", titles: page.title, prop: "extracts", explaintext: "1" });
      const detail = clean(value.query?.pages?.[0]?.extract ?? "", MAX_DETAIL);
      if (detail.length > page.text.length + 100) page.detail = detail;
    } catch {
      failed += 1;
    }
    if (next % 100 === 0) process.stdout.write(`${next}/${pages.length}\n`);
    await sleep(PAUSE_MS);
  }
}
await Promise.all([readDetails(), readDetails(), readDetails(), readDetails()]);
if (failed) process.stdout.write(`${failed} articles kept only their opening text\n`);
const output = {
  source: WIKI,
  license: "CC BY-NC-SA 4.0",
  fetchedAt: new Date().toISOString(),
  pages: pages.map((page) => ({ ...page, ...(aliases.has(page.title) ? { aliases: [...new Set(aliases.get(page.title))].slice(0, 12) } : {}) })),
};
mkdirSync(path.dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, `${JSON.stringify(output, null, 0).replace(/\},\{"title"/g, "},\n{\"title\"")}\n`);
process.stdout.write(`\nWrote ${pages.length} pages to ${OUTPUT}\n`);
