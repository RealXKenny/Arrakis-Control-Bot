import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const LANGUAGES = ["de", "es", "fr", "it", "ja", "ko", "pl", "pt-BR", "ru", "tr", "zh-CN", "zh-TW"];

/** The newest release of a notes file, as its version and the items of each section. */
function newest(file: string) {
  const block = readFileSync(file, "utf8").replace(/\r\n/gu, "\n").split(/^(?=## \[)/mu)[1] ?? "";
  return {
    version: /^## \[([^\]]+)\]/u.exec(block)?.[1],
    sections: block.split(/^### /mu).slice(1).map((section) => section.split("\n").filter((line) => line.startsWith("- "))),
  };
}

describe("release note translations", () => {
  const english = newest("CHANGELOG.md");

  // The dashboard shows these behind the release post's Translate button, so English copies are not translations.
  it.each(LANGUAGES)("has the newest release translated into %s", (language) => {
    const notes = newest(`.github/changelog-translations/${language}.md`);
    expect(notes.version).toBe(english.version);
    expect(notes.sections.map((items) => items.length)).toEqual(english.sections.map((items) => items.length));
    expect(notes.sections.flat().filter((item) => english.sections.flat().includes(item))).toEqual([]);
  });
});
