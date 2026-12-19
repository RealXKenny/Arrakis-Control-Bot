#!/usr/bin/env python3
"""Builds the bundled image fonts in data/fonts/ (#63).

The bot draws leaderboard, level and spice map images with node-canvas, which only knows the fonts installed on the
host. Hosting images often have no Japanese, Korean or Chinese fonts, so translated headings would draw as empty boxes.
This script writes the fonts the bot registers itself (src/shared/discord/canvasFonts.ts):

- NotoSans-Regular.ttf and NotoSans-Bold.ttf, copied whole: Latin, Greek and Cyrillic for every European language.
- NotoSans{JP,KR,SC,TC}-{Regular,Bold}.otf, cut down to what images need, so the four regions stay a few megabytes
  instead of about 50: ASCII and punctuation, CJK symbols, full-width forms, kana, every character in that language's
  phrase catalog (src/shared/i18n/catalogs/<language>.json), plus each region's common characters (JIS X 0208 level 1
  kanji, the 2,350 KS X 1001 Hangul syllables, GB 2312 level 1 and Big5 level 1 hanzi) so most member names draw too.

Run it after adding catalog text with new CJK characters (tests/shared/discord/canvasFonts.test.ts fails until then):

    pip install fonttools
    python3 scripts/build-image-fonts.py --source <folder with the original fonts>

The originals (SIL Open Font License 1.1: data/fonts/OFL.txt for Noto Sans, data/fonts/OFL-CJK.txt for Noto Sans CJK)
come from:

- https://raw.githubusercontent.com/notofonts/notofonts.github.io/main/fonts/NotoSans/hinted/ttf/NotoSans-{Regular,Bold}.ttf
- https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/SubsetOTF/{JP,KR,SC,TC}/NotoSans{JP,KR,SC,TC}-{Regular,Bold}.otf

The output is deterministic for the same inputs, so an unchanged catalog rewrites identical files.
"""

import argparse
import json
import pathlib
import shutil

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
CATALOGS = ROOT / "src" / "shared" / "i18n" / "catalogs"
OUT = ROOT / "data" / "fonts"

# Region font, the catalog languages it draws, and its common-character set.
REGIONS = {"JP": ["ja"], "KR": ["ko"], "SC": ["zh-CN"], "TC": ["zh-TW"]}


def decode_pairs(encoding, leads, trails):
    chars = set()
    for lead in leads:
        for trail in trails:
            try:
                chars.add(bytes([lead, trail]).decode(encoding))
            except UnicodeDecodeError:
                pass
    return chars


def common(region):
    if region == "JP":
        return decode_pairs("euc_jp", range(0xB0, 0xD0), range(0xA1, 0xFF))
    if region == "SC":
        return decode_pairs("gb2312", range(0xB0, 0xD8), range(0xA1, 0xFF))
    if region == "TC":
        trails = list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF))
        chars = decode_pairs("big5", range(0xA4, 0xC6), trails)
        return chars | decode_pairs("big5", [0xC6], range(0x40, 0x7F))
    return {chr(code) for code in range(0xAC00, 0xD7A4) if len(chr(code).encode("euc_kr", "ignore")) == 2}


def catalog_chars(language):
    catalog = json.loads((CATALOGS / f"{language}.json").read_text("utf-8"))
    return {char for text in catalog.values() for char in text}


def base_chars():
    ranges = [(0x20, 0x7F), (0xA0, 0x100), (0x2000, 0x2070), (0x3000, 0x3100), (0xFF00, 0xFFF0)]
    return {chr(code) for start, end in ranges for code in range(start, end)}


def build(source):
    OUT.mkdir(parents=True, exist_ok=True)
    for weight in ("Regular", "Bold"):
        shutil.copyfile(source / f"NotoSans-{weight}.ttf", OUT / f"NotoSans-{weight}.ttf")
    for region, languages in REGIONS.items():
        chars = base_chars() | common(region)
        for language in languages:
            chars |= catalog_chars(language)
        for weight in ("Regular", "Bold"):
            font = TTFont(source / f"NotoSans{region}-{weight}.otf", recalcTimestamp=False)
            options = subset.Options()
            options.layout_features = ["*"]
            options.name_IDs = ["*"]
            options.name_languages = ["*"]
            options.notdef_outline = True
            options.recalc_timestamp = False
            subsetter = subset.Subsetter(options)
            subsetter.populate(unicodes=sorted(ord(char) for char in chars))
            subsetter.subset(font)
            target = OUT / f"NotoSans{region}-{weight}.otf"
            font.save(target)
            print(f"{target.relative_to(ROOT)}: {len(chars)} characters, {target.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", required=True, type=pathlib.Path, help="folder with the original Noto fonts")
    build(parser.parse_args().source)
