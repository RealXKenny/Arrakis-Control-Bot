import { translate } from "../i18n/botPhrases.js";
import type { BotLanguage } from "../i18n/languages.js";

/**
 * Text for drawn images (#63), from the same phrase catalog as the bot's replies.
 *
 * Images are written in English like every feature, and each string passes through `translate` before it is drawn,
 * so a catalog row covers both a reply and an image. Headings that the design shows in capitals are stored in the
 * catalog in sentence case and capitalised after translation with the language's own rules (Turkish dotted İ, German
 * ß), since capitalised catalog rows would not match the same words elsewhere. Text with no catalog row stays English.
 */
interface ImageText {
  readonly language: BotLanguage;
  /** The catalog translation of an English string, or the English when there is no row. */
  text(english: string): string;
  /** {@link text}, then capitalised for headings. */
  caps(english: string): string;
  /** A number with the language's digit grouping. */
  number(value: number): string;
}

function imageText(language: BotLanguage = "en"): ImageText {
  return {
    language,
    text: (english) => translate(language, english),
    caps: (english) => translate(language, english).toLocaleUpperCase(language),
    number: (value) => value.toLocaleString(language),
  };
}

export { imageText, type ImageText };
