import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { FONT_FILES, canvasFont, fontFamilies, registerImageFonts } from "../../../src/shared/discord/canvasFonts.js";
import { imageText } from "../../../src/shared/discord/imageText.js";
import { BOT_PHRASE_ROWS } from "../../../src/shared/i18n/phrases/botPhraseRows.js";

const FONT_DIR = path.resolve("data", "fonts");

/**
 * Reads the characters a TrueType/OpenType font maps (its `cmap` table, formats 4 and 12), so the test can prove the
 * bundled fonts cover every catalog character without a font library.
 */
function mappedCharacters(file: string): Set<number> {
  const data = fs.readFileSync(path.join(FONT_DIR, file));
  const tables = data.readUInt16BE(4);
  let cmap = -1;
  for (let index = 0; index < tables; index += 1) {
    const record = 12 + index * 16;
    if (data.toString("latin1", record, record + 4) === "cmap") cmap = data.readUInt32BE(record + 8);
  }
  if (cmap < 0) throw new Error(`${file} has no cmap table`);
  const codes = new Set<number>();
  const subtables = data.readUInt16BE(cmap + 2);
  for (let index = 0; index < subtables; index += 1) {
    const offset = cmap + data.readUInt32BE(cmap + 4 + index * 8 + 4);
    const format = data.readUInt16BE(offset);
    if (format === 12) {
      const groups = data.readUInt32BE(offset + 12);
      for (let group = 0; group < groups; group += 1) {
        const start = data.readUInt32BE(offset + 16 + group * 12);
        const end = data.readUInt32BE(offset + 20 + group * 12);
        for (let code = start; code <= end; code += 1) codes.add(code);
      }
    } else if (format === 4) {
      const segments = data.readUInt16BE(offset + 6) / 2;
      const ends = offset + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const ranges = deltas + segments * 2;
      for (let segment = 0; segment < segments; segment += 1) {
        const start = data.readUInt16BE(starts + segment * 2);
        const end = data.readUInt16BE(ends + segment * 2);
        const rangeOffset = data.readUInt16BE(ranges + segment * 2);
        for (let code = start; code <= end && code !== 0xffff; code += 1) {
          if (rangeOffset === 0) codes.add(code);
          else {
            const glyph = data.readUInt16BE(ranges + segment * 2 + rangeOffset + (code - start) * 2);
            if (glyph !== 0) codes.add(code);
          }
        }
      }
    }
  }
  return codes;
}

const catalog = (language: string) => JSON.parse(fs.readFileSync(path.resolve("src", "shared", "i18n", "catalogs", `${language}.json`), "utf8")) as Record<string, string>;

/** Letters only: emoji, arrows and other symbols in catalog text are drawn from system fonts by design. */
function letters(texts: Iterable<string>): Set<string> {
  const found = new Set<string>();
  for (const text of texts) for (const character of text) if (/\p{L}/u.test(character)) found.add(character);
  return found;
}

describe("bundled image fonts (#63)", () => {
  it("registers every bundled font file", () => {
    expect(registerImageFonts()).toEqual({ loaded: FONT_FILES.length, missing: [] });
    for (const { file } of FONT_FILES) expect(fs.existsSync(path.join(FONT_DIR, file)), file).toBe(true);
    expect(fs.existsSync(path.join(FONT_DIR, "OFL.txt"))).toBe(true);
    expect(fs.existsSync(path.join(FONT_DIR, "OFL-CJK.txt"))).toBe(true);
  });

  it("puts the reader's region first so shared Han characters take its shapes", () => {
    expect(fontFamilies("ja")).toBe('"Arrakis Noto Sans", "Arrakis Noto Sans JP", "Arrakis Noto Sans KR", "Arrakis Noto Sans SC", "Arrakis Noto Sans TC", sans-serif');
    expect(fontFamilies("zh-TW").split(", ").slice(0, 2)).toEqual(['"Arrakis Noto Sans"', '"Arrakis Noto Sans TC"']);
    expect(fontFamilies("de")).toBe(fontFamilies("en"));
    expect(canvasFont("bold 18px", "ko")).toMatch(/^bold 18px "Arrakis Noto Sans", "Arrakis Noto Sans KR",/);
  });

  // Fails after catalog text gains a character the cut-down fonts lack: run scripts/build-image-fonts.py.
  it.each([
    ["ja", "JP"],
    ["ko", "KR"],
    ["zh-CN", "SC"],
    ["zh-TW", "TC"],
  ])("the %s catalog is fully covered by the %s fonts", (language, region) => {
    for (const weight of ["Regular", "Bold"]) {
      const mapped = mappedCharacters(`NotoSans${region}-${weight}.otf`);
      const missing = [...letters(Object.values(catalog(language)))].filter((character) => !mapped.has(character.codePointAt(0)!));
      expect(missing, `${region} ${weight}`).toEqual([]);
    }
  });

  it("covers every Latin, Greek and Cyrillic language catalog with Noto Sans", () => {
    const texts = [...BOT_PHRASE_ROWS.flat(), ...["es", "it", "pl", "pt-BR", "ru", "tr"].flatMap((language) => Object.values(catalog(language)))];
    const needed = [...letters(texts)].filter((character) => /\p{Script=Latin}|\p{Script=Greek}|\p{Script=Cyrillic}/u.test(character));
    for (const weight of ["Regular", "Bold"]) {
      const mapped = mappedCharacters(`NotoSans-${weight}.ttf`);
      expect(needed.filter((character) => !mapped.has(character.codePointAt(0)!)), weight).toEqual([]);
    }
  });

  it("keeps common names drawable: frequent kanji, Hangul and hanzi outside the catalogs", () => {
    expect(mappedCharacters("NotoSansJP-Regular.otf").has("龍".codePointAt(0)!)).toBe(true);
    expect(mappedCharacters("NotoSansKR-Regular.otf").has("힘".codePointAt(0)!)).toBe(true);
    expect(mappedCharacters("NotoSansSC-Regular.otf").has("龙".codePointAt(0)!)).toBe(true);
    expect(mappedCharacters("NotoSansTC-Regular.otf").has("龍".codePointAt(0)!)).toBe(true);
  });
});

describe("image text (#63)", () => {
  it("translates through the catalog and capitalises with the language's rules", () => {
    expect(imageText("de").caps("Server leaderboard")).toBe("SERVER-RANGLISTE");
    // Turkish capital of i is İ, not I.
    expect(imageText("tr").caps("Community levels")).toBe("TOPLULUK SEVİYELERİ");
    expect(imageText("ja").caps("Server leaderboard")).toBe("サーバーランキング");
    expect(imageText("en").caps("Server leaderboard")).toBe("SERVER LEADERBOARD");
    expect(imageText("fr").text("Text with no catalog row")).toBe("Text with no catalog row");
    expect(imageText("de").number(1234567)).toBe("1.234.567");
  });
});
