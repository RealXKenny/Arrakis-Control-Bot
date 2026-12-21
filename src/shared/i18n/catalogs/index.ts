/**
 * The bot's text in every language beyond English, German and French (those sit in `phrases/botPhraseRows.ts`),
 * one JSON file per language keyed by the English exactly as the code writes it. `{0}`, `{1}` stay as values.
 *
 * The files are read when their language is first needed, not when the bot starts (#61): `PhraseBook` calls
 * `loadBotCatalog` the first time it translates into a language, and keeps only its compiled form. `tsconfig.json`
 * includes these JSON files so `npm run build` copies them next to this module in `dist/`.
 */
import { readFileSync } from "node:fs";

import type { TranslatedLanguage } from "../languages.js";
import type { PhraseCatalog } from "../phraseBook.js";

type CatalogLanguage = Exclude<TranslatedLanguage, "de" | "fr">;

const BOT_CATALOG_LANGUAGES = ["es", "it", "ja", "ko", "pl", "pt-BR", "ru", "tr", "zh-CN", "zh-TW"] as const satisfies readonly CatalogLanguage[];

/**
 * Reads one language's catalog. Only string values are kept, so a damaged file can never put anything else into a
 * reply. Throws if the file is missing or not JSON: it ships with the bot, so that is a broken install, not a
 * missing translation, and the error surfaces on the first message in that language instead of being hidden.
 */
function loadBotCatalog(language: CatalogLanguage): PhraseCatalog {
  const parsed = JSON.parse(readFileSync(new URL(`./${language}.json`, import.meta.url), "utf8")) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`The ${language} phrase catalog is not a JSON object.`);
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Every catalog language with its loader, in the shape `PhraseBook` takes. */
const BOT_CATALOGS: Readonly<Record<CatalogLanguage, () => PhraseCatalog>> = Object.fromEntries(
  BOT_CATALOG_LANGUAGES.map((language) => [language, () => loadBotCatalog(language)]),
) as Record<CatalogLanguage, () => PhraseCatalog>;

export { BOT_CATALOG_LANGUAGES, BOT_CATALOGS, loadBotCatalog, type CatalogLanguage };
