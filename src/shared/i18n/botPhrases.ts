import type { BotLanguage } from "./languages";
import { PhraseBook } from "./phraseBook";
import { BOT_PHRASE_ROWS } from "./phrases/botPhraseRows";

/** The bot's German and French phrase catalog, built once per process. */
const BOT_PHRASES = new PhraseBook(BOT_PHRASE_ROWS);

/** Translates English bot text into the given language; text without a catalog entry stays English. */
function translate(language: BotLanguage, text: string): string {
  return BOT_PHRASES.translate(language, text);
}

export { BOT_PHRASES, translate };
