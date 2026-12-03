import { describe, expect, it } from "vitest";

import { PhraseBook } from "../../../src/shared/i18n/phraseBook";
import { BOT_LANGUAGES, DISCORD_LOCALES, resolveLanguage, supportedLanguage } from "../../../src/shared/i18n/languages";

const book = new PhraseBook([
  ["Nothing is playing right now.", "Gerade läuft nichts.", "Rien n'est en cours de lecture."],
  ["## Your reminders\n{0}", "## Deine Erinnerungen\n{0}", "## Vos rappels\n{0}"],
  ["Double XP {0} from {1} until {2}.", "Doppel-XP {0} von {1} bis {2}.", "Double XP {0} du {1} au {2}."],
  ["is active", "ist aktiv", "est actif"],
  ["{0}'s community card", "Community-Karte von {0}", "Carte communautaire de {0}"],
  ["Volume set to {0}%.", "Lautstärke auf {0} % gesetzt.", "Volume réglé sur {0} %."],
  ["ready", "bereit", "prêt"],
  ["too high", "zu hoch", "trop haut"],
  ["Please wait.", "Bitte warte.", "Veuillez patienter."],
  ["{0} {1}", "{1} {0}", "{1} {0}"],
]);

describe("PhraseBook", () => {
  it("keeps English and unknown text exactly as written", () => {
    expect(book.translate("en", "Nothing is playing right now.")).toBe("Nothing is playing right now.");
    expect(book.translate("de", "Spice must flow")).toBe("Spice must flow");
    expect(book.translate("de", "")).toBe("");
  });

  it("translates exact phrases and keeps markdown and emoji decoration", () => {
    expect(book.translate("de", "Nothing is playing right now.")).toBe("Gerade läuft nichts.");
    expect(book.translate("fr", "-# 🎵 **Nothing is playing right now.**")).toBe("-# 🎵 **Rien n'est en cours de lecture.**");
    expect(book.translate("de", "## Your reminders\n`#1` buy spice")).toBe("## Deine Erinnerungen\n`#1` buy spice");
  });

  it("fills templates, lets values move and translates phrase values", () => {
    expect(book.translate("de", "Double XP is active from <t:1:F> until <t:2:F>.")).toBe("Doppel-XP ist aktiv von <t:1:F> bis <t:2:F>.");
    expect(book.translate("de", "Paul's community card")).toBe("Community-Karte von Paul");
    expect(book.translate("fr", "Volume set to 40%.")).toBe("Volume réglé sur 40 %.");
  });

  it("ignores templates that are only values, so names are never reshuffled", () => {
    expect(book.translate("de", "Paul Atreides")).toBe("Paul Atreides");
  });

  it("translates the pieces of joined lines and multi-sentence text", () => {
    expect(book.translate("de", "✅ ready · ⚠️ too high")).toBe("✅ bereit · ⚠️ zu hoch");
    expect(book.translate("fr", "Nothing is playing right now. Please wait.")).toBe("Rien n'est en cours de lecture. Veuillez patienter.");
    expect(book.translate("fr", "Nothing is playing right now. Unknown words.")).toBe("Rien n'est en cours de lecture. Unknown words.");
  });
});

describe("more languages", () => {
  it("translates from a per-language catalog and falls back to English per language", () => {
    const book = new PhraseBook([["Nothing is playing right now.", "Gerade läuft nichts.", "Rien n'est en cours de lecture."]], {
      es: { "Nothing is playing right now.": "Ahora mismo no suena nada.", "Queued {0} tracks.": "{0} pistas en cola." },
    });
    expect(book.translate("es", "Nothing is playing right now.")).toBe("Ahora mismo no suena nada.");
    expect(book.translate("es", "Queued 4 tracks.")).toBe("4 pistas en cola.");
    expect(book.translate("de", "Queued 4 tracks.")).toBe("Queued 4 tracks.");
    expect(book.translate("ja", "Nothing is playing right now.")).toBe("Nothing is playing right now.");
  });
});

describe("bot languages", () => {
  it("maps every Discord locale to a bot language", () => {
    const discord = ["id", "da", "de", "en-GB", "en-US", "es-ES", "es-419", "fr", "hr", "it", "lt", "hu", "nl", "no", "pl", "pt-BR", "ro", "fi", "sv-SE", "vi", "tr", "cs", "el", "bg", "ru", "uk", "hi", "th", "zh-CN", "ja", "zh-TW", "ko"];
    for (const locale of discord) expect(supportedLanguage(locale), locale).not.toBeNull();
    expect(supportedLanguage("de")).toBe("de");
    expect(supportedLanguage("en-GB")).toBe("en");
    expect(supportedLanguage("es-419")).toBe("es");
    expect(supportedLanguage("sv-SE")).toBe("sv");
    expect(supportedLanguage("zh-TW")).toBe("zh-TW");
    expect(supportedLanguage("zh-Hant-HK")).toBe("zh-TW");
    expect(supportedLanguage("pt-PT")).toBe("pt-BR");
    expect(supportedLanguage("nb")).toBe("no");
    expect(supportedLanguage("ar")).toBeNull();
    expect(supportedLanguage(undefined)).toBeNull();
  });

  it("gives every translated language its Discord locales", () => {
    const covered = Object.values(DISCORD_LOCALES).flat();
    expect(new Set(covered).size).toBe(covered.length);
    for (const locale of covered) expect(supportedLanguage(locale), locale).not.toBe("en");
    expect(Object.keys(DISCORD_LOCALES).sort()).toEqual(BOT_LANGUAGES.filter((language) => language !== "en").sort());
  });

  it("uses the member's language first, then the server's, then English", () => {
    expect(resolveLanguage("de", "fr")).toBe("de");
    expect(resolveLanguage("en-US", "de")).toBe("en");
    expect(resolveLanguage("es-ES", "fr")).toBe("es");
    expect(resolveLanguage("ar", "pt-BR")).toBe("pt-BR");
    expect(resolveLanguage("ar", "he")).toBe("en");
    expect(resolveLanguage(null, null)).toBe("en");
  });
});
