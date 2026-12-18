import type { LanguageChange } from "../../../infrastructure/http/dashboard/DashboardLanguageClient.js";
import { BOT_LANGUAGES, type BotLanguage } from "../../../shared/i18n/languages.js";

/**
 * Each language under its own name, as members look for it. These are names, not phrases: they stay as written in
 * every language (the `/language` choices and the replies both use them).
 */
export const LANGUAGE_NAMES: Readonly<Record<BotLanguage, string>> = {
  en: "English",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  it: "Italiano",
  ja: "日本語",
  ko: "한국어",
  pl: "Polski",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  tr: "Türkçe",
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
};

/** The choice value for Automatic; every other choice value is a `BOT_LANGUAGES` code. */
export const AUTOMATIC = "automatic";

export const LANGUAGE_CHOICES: ReadonlyArray<{ name: string; value: string }> = [
  { name: "Automatic (follow Discord)", value: AUTOMATIC },
  ...BOT_LANGUAGES.map((language) => ({ name: LANGUAGE_NAMES[language], value: language })),
];

/**
 * The reply body for `/language`, in English; the interaction localizer translates each line (after a change, into
 * the newly picked language). `action` says what the member asked for; `discordLanguage` is what Automatic means for
 * them right now.
 */
export function languageCardBody(action: "status" | "set" | "clear", result: LanguageChange, discordLanguage: BotLanguage): string {
  if (result.status !== "ok") {
    return result.status === "limited"
      ? "You changed your language too often. Please wait a minute and try again."
      : "Your language setting is unavailable right now. Please try again shortly.";
  }
  const lines: string[] = [];
  if (result.locale) {
    lines.push(action === "set"
      ? `Done. Arrakis Control now answers you in **${LANGUAGE_NAMES[result.locale]}**, here and on the dashboard.`
      : `You picked **${LANGUAGE_NAMES[result.locale]}**. Arrakis Control answers you in it here and on the dashboard.`);
  } else {
    lines.push(action === "clear"
      ? "Done. Arrakis Control follows your Discord language again, and the dashboard follows your browser."
      : `Automatic: Arrakis Control follows your Discord language (now **${LANGUAGE_NAMES[discordLanguage]}**).`);
  }
  lines.push(`Change it with \`/language\`, or with the **Language** menu at the bottom of any [dashboard page](${result.url}).`);
  return lines.join("\n");
}
