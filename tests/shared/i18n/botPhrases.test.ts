import { describe, expect, it } from "vitest";

import { BOT_PHRASE_ROWS } from "../../../src/shared/i18n/phrases/botPhraseRows.js";
import { translate } from "../../../src/shared/i18n/botPhrases.js";

const placeholders = (text: string): string[] => [...new Set(text.match(/\{\d\}/g) ?? [])].sort();

describe("bot phrase catalog", () => {
  it("has one row per English text, with German and French filled in", () => {
    const english = BOT_PHRASE_ROWS.map(([en]) => en);
    expect(new Set(english).size).toBe(english.length);
    for (const [en, de, fr] of BOT_PHRASE_ROWS) {
      expect(de.trim(), en).not.toBe("");
      expect(fr.trim(), en).not.toBe("");
    }
  });

  it("never invents values or loses line structure in a translation", () => {
    for (const [en, de, fr] of BOT_PHRASE_ROWS) {
      const known = placeholders(en);
      for (const translated of [de, fr]) {
        expect(placeholders(translated).every((value) => known.includes(value)), `${en} -> ${translated}`).toBe(true);
        expect(translated.split("\n").length, `${en} -> ${translated}`).toBe(en.split("\n").length);
      }
    }
  });

  it("translates real bot replies", () => {
    expect(translate("de", "Nothing is playing right now.")).toBe("Gerade läuft nichts.");
    expect(translate("fr", "You have no reminders waiting.")).toBe("Vous n'avez aucun rappel en attente.");
    expect(translate("de", "⏰ Got it. I'll remind you <t:5:R> (<t:5:f>) in this channel. This is reminder **#3**."))
      .toBe("⏰ Alles klar. Ich erinnere dich <t:5:R> (<t:5:f>) in diesem Kanal. Das ist Erinnerung **#3**.");
    expect(translate("fr", "<#123> is now **Under Review**.")).toBe("<#123> est maintenant **En cours d'examen**.");
  });
});
