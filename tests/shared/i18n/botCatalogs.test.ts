import { describe, expect, it } from "vitest";

import { BOT_CATALOG_LANGUAGES, loadBotCatalog } from "../../../src/shared/i18n/catalogs/index.js";
import { BOT_LANGUAGES } from "../../../src/shared/i18n/languages.js";
import { BOT_PHRASE_ROWS } from "../../../src/shared/i18n/phrases/botPhraseRows.js";
import { translate } from "../../../src/shared/i18n/botPhrases.js";

const placeholders = (text: string): Set<string> => new Set(text.match(/\{\d\}/g) ?? []);
// Values glued to an English word (`backup{1}`, filled with "s" or "") may be dropped where a language has no such plural.
const required = (text: string): string[] => [...placeholders(text)].filter((value) => new RegExp(`(?<![A-Za-z])\\{${value.slice(1, -1)}\\}`).test(text));
const english = BOT_PHRASE_ROWS.map(([en]) => en);

/** Every language beyond English, German and French lives in `catalogs/<code>.json` and must be complete. */
describe("bot language catalogs", () => {
  it("has a catalog for every language except English, German and French", () => {
    expect([...BOT_CATALOG_LANGUAGES].sort()).toEqual(BOT_LANGUAGES.filter((language) => !["en", "de", "fr"].includes(language)).sort());
  });

  for (const language of BOT_CATALOG_LANGUAGES) {
    it(`${language}: translates every row, keeps its values and lines, and lists nothing that is gone`, () => {
      const catalog = loadBotCatalog(language);
      const listed = new Set(english);
      expect(Object.keys(catalog).filter((text) => !listed.has(text))).toEqual([]);
      expect(english.filter((text) => !catalog[text]?.trim())).toEqual([]);
      for (const [en, translated] of Object.entries(catalog)) {
        const known = placeholders(en);
        const own = placeholders(translated);
        expect([...own].filter((value) => !known.has(value)), `${en} -> ${translated}`).toEqual([]);
        expect(required(en).filter((value) => !own.has(value)), `${en} -> ${translated}`).toEqual([]);
        expect(translated.split("\n").length, `${en} -> ${translated}`).toBe(en.split("\n").length);
      }
    });
  }

  it("answers in the member's language", () => {
    for (const language of BOT_CATALOG_LANGUAGES) {
      const reply = translate(language, "Nothing is playing right now.");
      expect(reply, language).not.toBe("Nothing is playing right now.");
      expect(reply, language).toBe(loadBotCatalog(language)["Nothing is playing right now."]);
    }
  });
});
