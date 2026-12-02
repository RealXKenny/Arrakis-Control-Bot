/** Languages the bot answers in. Everything not listed falls back to English. */
const BOT_LANGUAGES = ["en", "de", "fr"] as const;

type BotLanguage = typeof BOT_LANGUAGES[number];

/** Discord locales that receive slash-command localizations, per translated language. */
const DISCORD_LOCALES: Readonly<Record<Exclude<BotLanguage, "en">, readonly string[]>> = {
  de: ["de"],
  fr: ["fr"],
};

/** Maps a Discord locale such as `de`, `fr` or `en-US` to a bot language, or null when it is not supported. */
function supportedLanguage(locale: string | null | undefined): BotLanguage | null {
  const base = locale?.trim().toLowerCase().split(/[-_]/)[0];
  return base && (BOT_LANGUAGES as readonly string[]).includes(base) ? base as BotLanguage : null;
}

/**
 * Picks the reply language: the member's own Discord language first, then the server's community language
 * (for members whose Discord language is not translated yet), then English.
 */
function resolveLanguage(userLocale: string | null | undefined, guildLocale?: string | null): BotLanguage {
  return supportedLanguage(userLocale) ?? supportedLanguage(guildLocale) ?? "en";
}

export { BOT_LANGUAGES, DISCORD_LOCALES, resolveLanguage, supportedLanguage, type BotLanguage };
