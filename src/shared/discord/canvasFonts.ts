import fs from "node:fs";
import path from "node:path";

import { registerFont } from "canvas";

import type { BotLanguage } from "../i18n/languages.js";

/**
 * Bundled fonts for every image the bot draws (#63).
 *
 * node-canvas only knows the fonts installed on the host, and hosting images rarely ship Japanese, Korean or Chinese
 * fonts, so translated headings and CJK member names would draw as empty boxes. The bot therefore registers its own
 * Noto fonts from `data/fonts/` (built by `scripts/build-image-fonts.py`, SIL Open Font License) under family names no
 * system font uses, and every drawing names them through {@link canvasFont}.
 *
 * - "Arrakis Noto Sans" covers Latin, Greek and Cyrillic: English, German, Spanish, French, Italian, Polish,
 *   Portuguese, Russian and Turkish.
 * - "Arrakis Noto Sans JP/KR/SC/TC" cover Japanese, Korean, Simplified and Traditional Chinese. They are cut down to
 *   each language's phrase catalog plus its common characters, so rare characters in names fall back to system fonts.
 *
 * Han characters are drawn differently in each region, so the member's own region comes first in the family list and
 * the other regions follow for names in other scripts. `sans-serif` stays last for anything the bundle lacks.
 *
 * Fonts must be registered before the first canvas is created (Pango reads its font list once), so registration runs
 * when this module is first imported; `imageFactory.ts`, which draws the first banner, imports it. A missing font file
 * is logged once and the bot keeps drawing with system fonts rather than failing to start.
 */

type CjkRegion = "JP" | "KR" | "SC" | "TC";

const LATIN_FAMILY = "Arrakis Noto Sans";
const CJK_REGIONS: readonly CjkRegion[] = ["JP", "KR", "SC", "TC"];
const cjkFamily = (region: CjkRegion) => `Arrakis Noto Sans ${region}`;

const REGION_FOR: Partial<Record<BotLanguage, CjkRegion>> = { ja: "JP", ko: "KR", "zh-CN": "SC", "zh-TW": "TC" };

/** Every bundled file and the family and weight it is registered under. */
const FONT_FILES: ReadonlyArray<{ file: string; family: string; weight: "normal" | "bold" }> = [
  { file: "NotoSans-Regular.ttf", family: LATIN_FAMILY, weight: "normal" },
  { file: "NotoSans-Bold.ttf", family: LATIN_FAMILY, weight: "bold" },
  ...CJK_REGIONS.flatMap((region) => [
    { file: `NotoSans${region}-Regular.otf`, family: cjkFamily(region), weight: "normal" as const },
    { file: `NotoSans${region}-Bold.otf`, family: cjkFamily(region), weight: "bold" as const },
  ]),
];

let registered: { loaded: number; missing: string[] } | null = null;

/**
 * Registers the bundled fonts once per process. Returns which files were missing (empty when all loaded), so tests and
 * the startup check can report a broken install.
 */
function registerImageFonts(fontDirectory = path.resolve(process.cwd(), "data", "fonts")): { loaded: number; missing: string[] } {
  if (registered) return registered;
  const result = { loaded: 0, missing: [] as string[] };
  for (const { file, family, weight } of FONT_FILES) {
    const fontPath = path.join(fontDirectory, file);
    try {
      if (!fs.existsSync(fontPath)) throw new Error("not found");
      registerFont(fontPath, { family, weight });
      result.loaded += 1;
    } catch {
      result.missing.push(file);
    }
  }
  if (result.missing.length > 0) {
    // Dev note: the logger lives above shared/, so this one startup line goes straight to stderr.
    process.stderr.write(`[IMAGES] Bundled image fonts missing (${result.missing.join(", ")}); images use system fonts instead.\n`);
  }
  registered = result;
  return result;
}

/** The font family list for a language: Latin first, the language's CJK region next, then the other regions. */
function fontFamilies(language: BotLanguage = "en"): string {
  const own = REGION_FOR[language];
  const regions = own ? [own, ...CJK_REGIONS.filter((region) => region !== own)] : CJK_REGIONS;
  return [LATIN_FAMILY, ...regions.map(cjkFamily)].map((family) => `"${family}"`).join(", ") + ", sans-serif";
}

/**
 * A canvas `font` value such as `bold 18px "Arrakis Noto Sans", …, sans-serif`.
 *
 * @param style The CSS font prefix without a family, for example `"bold 18px"` or `"italic 15px"`.
 * @param language The language the image is drawn in; it decides which Han shapes win for shared characters.
 */
function canvasFont(style: string, language: BotLanguage = "en"): string {
  return `${style} ${fontFamilies(language)}`;
}

registerImageFonts();

export { FONT_FILES, canvasFont, fontFamilies, registerImageFonts };
