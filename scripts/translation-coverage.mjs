#!/usr/bin/env node
/* global console, process */
// Which bot texts are still missing in each language (roadmap b202). Reads the built catalogs: run `npm run build` first.
// Usage: node scripts/translation-coverage.mjs [language]   (with a language, lists that language's missing texts)
import { BOT_PHRASE_ROWS } from "../dist/src/shared/i18n/phrases/botPhraseRows.js";
import { BOT_CATALOG_LANGUAGES, loadBotCatalog } from "../dist/src/shared/i18n/catalogs/index.js";

/** Every English text the bot translates, with the languages that have it. German and French live in the rows. */
export function coverage(rows, catalogs) {
  const english = new Set(rows.map((row) => row[0]));
  for (const catalog of Object.values(catalogs)) for (const key of Object.keys(catalog)) english.add(key);
  const fromRows = (index) => Object.fromEntries(rows.filter((row) => row[index]).map((row) => [row[0], row[index]]));
  const languages = { de: fromRows(1), fr: fromRows(2) };
  for (const [language, catalog] of Object.entries(catalogs)) languages[language] = { ...languages[language], ...catalog };
  const missing = Object.fromEntries(Object.entries(languages).map(([language, texts]) => [language, [...english].filter((text) => !texts[text]?.trim())]));
  return { total: english.size, missing };
}

const { total, missing } = coverage(BOT_PHRASE_ROWS, Object.fromEntries(BOT_CATALOG_LANGUAGES.map((language) => [language, loadBotCatalog(language)])));
const wanted = process.argv[2];
if (wanted) {
  if (!missing[wanted]) throw new Error(`Unknown language ${wanted}. Choose one of: ${Object.keys(missing).join(", ")}`);
  console.log(missing[wanted].join("\n"));
} else {
  console.log(`${total} texts`);
  for (const [language, texts] of Object.entries(missing)) console.log(`${language.padEnd(6)} ${texts.length} missing`);
}
