import { BOT_CATALOGS } from "./catalogs/index.js";
import type { BotLanguage } from "./languages.js";
import { PhraseBook } from "./phraseBook.js";
import { BOT_PHRASE_ROWS } from "./phrases/botPhraseRows.js";

/** The bot's phrase catalog in every language, built once per process. */
const BOT_PHRASES = new PhraseBook(BOT_PHRASE_ROWS, BOT_CATALOGS);

/** Translates English bot text into the given language; text without a catalog entry stays English. */
function translate(language: BotLanguage, text: string): string {
  return BOT_PHRASES.translate(language, text);
}

export { BOT_PHRASES, translate };
