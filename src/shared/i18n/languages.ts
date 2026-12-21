/**
 * Languages the bot answers in, by Discord's locale codes. A language joins this list once its catalog is complete.
 * Spanish (Spain) and Spanish (Latin America) share one catalog, and English (US) and English (UK) are both English.
 * Everything else falls back to the server's language, then English.
 */
const BOT_LANGUAGES = ["en", "de", "es", "fr", "it", "ja", "ko", "pl", "pt-BR", "ru", "tr", "zh-CN", "zh-TW"] as const;

type BotLanguage = typeof BOT_LANGUAGES[number];
type TranslatedLanguage = Exclude<BotLanguage, "en">;

/** Discord locales that receive slash-command localizations, per translated language. */
const DISCORD_LOCALES: Readonly<Record<TranslatedLanguage, readonly string[]>> = {
  de: ["de"],
  es: ["es-ES", "es-419"],
  fr: ["fr"],
  it: ["it"],
  ja: ["ja"],
  ko: ["ko"],
  pl: ["pl"],
  "pt-BR": ["pt-BR"],
  ru: ["ru"],
  tr: ["tr"],
  "zh-CN": ["zh-CN"],
  "zh-TW": ["zh-TW"],
};

const BY_LOWER: ReadonlyMap<string, BotLanguage> = new Map(BOT_LANGUAGES.map((language) => [language.toLowerCase(), language]));

/**
 * Maps a Discord locale such as `de`, `es-419`, `pt-BR`, `zh-TW` or `en-US` to a bot language, or null when it is not
 * supported. Other tags work too: Portuguese reads Brazilian Portuguese, Bokmål and Nynorsk read Norwegian (once it is
 * listed), and
 * Chinese picks Traditional for Taiwan, Hong Kong, Macau and the Hant script.
 */
function supportedLanguage(locale: string | null | undefined): BotLanguage | null {
  const lower = locale?.trim().toLowerCase().replace(/_/g, "-");
  if (!lower) return null;
  const exact = BY_LOWER.get(lower);
  if (exact) return exact;
  const [base, ...rest] = lower.split("-");
  let target = base;
  if (base === "zh") target = rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-tw" : "zh-cn";
  else if (base === "pt") target = "pt-br";
  else if (base === "nb" || base === "nn") target = "no";
  return (target && BY_LOWER.get(target)) || null;
}

/**
 * Picks the reply language: the member's own Discord language first, then the server's community language
 * (for members whose Discord language is not translated yet), then English.
 */
function resolveLanguage(userLocale: string | null | undefined, guildLocale?: string | null): BotLanguage {
  return supportedLanguage(userLocale) ?? supportedLanguage(guildLocale) ?? "en";
}

export { BOT_LANGUAGES, DISCORD_LOCALES, resolveLanguage, supportedLanguage, type BotLanguage, type TranslatedLanguage };
