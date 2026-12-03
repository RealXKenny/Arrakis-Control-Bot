/**
 * Languages the bot answers in: every language Discord offers. Codes follow Discord's locale codes; Spanish (Spain)
 * and Spanish (Latin America) share one catalog, and English (US) and English (UK) are both English. Everything else
 * falls back to English.
 */
const BOT_LANGUAGES = [
  "en", "bg", "cs", "da", "de", "el", "es", "fi", "fr", "hi", "hr", "hu", "id", "it", "ja", "ko", "lt", "nl", "no",
  "pl", "pt-BR", "ro", "ru", "sv", "th", "tr", "uk", "vi", "zh-CN", "zh-TW",
] as const;

type BotLanguage = typeof BOT_LANGUAGES[number];
type TranslatedLanguage = Exclude<BotLanguage, "en">;

/** Discord locales that receive slash-command localizations, per translated language. */
const DISCORD_LOCALES: Readonly<Record<TranslatedLanguage, readonly string[]>> = {
  bg: ["bg"],
  cs: ["cs"],
  da: ["da"],
  de: ["de"],
  el: ["el"],
  es: ["es-ES", "es-419"],
  fi: ["fi"],
  fr: ["fr"],
  hi: ["hi"],
  hr: ["hr"],
  hu: ["hu"],
  id: ["id"],
  it: ["it"],
  ja: ["ja"],
  ko: ["ko"],
  lt: ["lt"],
  nl: ["nl"],
  no: ["no"],
  pl: ["pl"],
  "pt-BR": ["pt-BR"],
  ro: ["ro"],
  ru: ["ru"],
  sv: ["sv-SE"],
  th: ["th"],
  tr: ["tr"],
  uk: ["uk"],
  vi: ["vi"],
  "zh-CN": ["zh-CN"],
  "zh-TW": ["zh-TW"],
};

const BY_LOWER: ReadonlyMap<string, BotLanguage> = new Map(BOT_LANGUAGES.map((language) => [language.toLowerCase(), language]));

/**
 * Maps a Discord locale such as `de`, `es-419`, `sv-SE`, `zh-TW` or `en-US` to a bot language, or null when it is not
 * supported. Other tags work too: Portuguese reads Brazilian Portuguese, Bokmål and Nynorsk read Norwegian, and
 * Chinese picks Traditional for Taiwan, Hong Kong, Macau and the Hant script.
 */
function supportedLanguage(locale: string | null | undefined): BotLanguage | null {
  const lower = locale?.trim().toLowerCase().replace(/_/g, "-");
  if (!lower) return null;
  const exact = BY_LOWER.get(lower);
  if (exact) return exact;
  const [base, ...rest] = lower.split("-");
  if (base === "zh") return rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
  if (base === "pt") return "pt-BR";
  if (base === "nb" || base === "nn") return "no";
  return (base && BY_LOWER.get(base)) || null;
}

/**
 * Picks the reply language: the member's own Discord language first, then the server's community language
 * (for members whose Discord language is not translated yet), then English.
 */
function resolveLanguage(userLocale: string | null | undefined, guildLocale?: string | null): BotLanguage {
  return supportedLanguage(userLocale) ?? supportedLanguage(guildLocale) ?? "en";
}

export { BOT_LANGUAGES, DISCORD_LOCALES, resolveLanguage, supportedLanguage, type BotLanguage, type TranslatedLanguage };
