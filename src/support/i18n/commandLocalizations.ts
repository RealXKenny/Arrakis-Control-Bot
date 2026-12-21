import { translate } from "../../shared/i18n/botPhrases.js";
import { DISCORD_LOCALES } from "../../shared/i18n/languages.js";

const DESCRIPTION_LIMIT = 100;

type Localizations = Record<string, string>;

interface LocalizableOption {
  description?: string;
  description_localizations?: Localizations | null;
  choices?: Array<{ name: string; name_localizations?: Localizations | null }>;
  options?: LocalizableOption[];
}

/** Every translated version of one English text, leaving out any that are untranslated or too long for Discord. */
function localizationsFor(english: string, limit = DESCRIPTION_LIMIT): Localizations | undefined {
  const result: Localizations = {};
  for (const [language, locales] of Object.entries(DISCORD_LOCALES)) {
    const translated = translate(language as keyof typeof DISCORD_LOCALES, english);
    if (translated === english || !translated.trim() || translated.length > limit) continue;
    for (const locale of locales) result[locale] = translated;
  }
  return Object.keys(result).length ? result : undefined;
}

function localizeOption<T extends LocalizableOption>(option: T): T {
  const result: T = { ...option };
  if (typeof option.description === "string" && !option.description_localizations) {
    const localized = localizationsFor(option.description);
    if (localized) result.description_localizations = localized;
  }
  if (Array.isArray(option.choices)) {
    result.choices = option.choices.map((choice) => {
      if (choice.name_localizations) return choice;
      const localized = localizationsFor(choice.name);
      return localized ? { ...choice, name_localizations: localized } : choice;
    });
  }
  if (Array.isArray(option.options)) result.options = option.options.map((child) => localizeOption(child));
  return result;
}

/**
 * Adds descriptions (and choice names) in every translated language to a slash command, so Discord shows them to
 * members in their own Discord language. Command and option names stay English, matching /help and the guides.
 */
function localizeCommandData<T extends object>(command: T): T {
  return localizeOption(command as LocalizableOption) as T;
}

export { localizationsFor, localizeCommandData };
