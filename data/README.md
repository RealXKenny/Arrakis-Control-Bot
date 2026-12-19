# Bundled game reference catalogs

These eight JSON files were supplied by the server owner on 2026-09-17 and are bundled in the build. Their source metadata and contents are preserved. Replace the files and rebuild to refresh them. They are about 2 MB, so the bot reads them the first time an admin command, autocomplete or name lookup needs one, not at start (#61).

- `admin-items.json`: item names and IDs for grant autocomplete and market-name fallback.
- `admin-skill-modules.json`: skill autocomplete and known maximum levels.
- `admin-vehicles.json`: vehicle choices, dependent templates and pair validation.
- `journey-tags.json`: journey-node autocomplete and aliases.
- `augment-compatibility.json`: prefix-based tag compatibility checks for known grant items and string augment IDs.
- `admin-xp-event-tags.json`: XP-event reference lookup; not an XP amount or an automatic reward.
- `hagga-regions.json`: map-specific area labels when a player API response contains a map and area ID.
- `market-seed-plan.json`: reference lookup and fallback display names; never used to seed listings or replace live prices.

Use `/player catalog catalog:<name> query:<text>` to search any dataset. Admin command suggestions return at most 25 choices. Identifiers longer than Discord's 100-character autocomplete limit can still be entered manually. Unknown identifiers are left for the live Console to validate, so newer game content is not blocked solely because it is absent here. Known incompatibilities are rejected; augment objects and inventory-instance IDs are not guessed from item templates.

## Fonts

`fonts/` holds the fonts every drawn image uses (roadmap #63), registered by `src/shared/discord/canvasFonts.ts`:
Noto Sans Regular and Bold for Latin, Greek and Cyrillic, and Noto Sans JP, KR, SC and TC Regular and Bold cut down to
each language's catalog text plus its common characters (JIS X 0208 level 1, KS X 1001 Hangul, GB 2312 level 1, Big5
level 1). They are licensed under the SIL Open Font License 1.1 (`OFL.txt`, `OFL-CJK.txt`). Rebuild the cut-down
fonts with `python3 scripts/build-image-fonts.py --source <originals>` (needs `pip install fonttools`; the script lists
where the originals come from) after catalog text gains new Japanese, Korean or Chinese characters;
`tests/shared/discord/canvasFonts.test.ts` fails until then.

## Command list

`commands.json` is generated, not supplied: every slash command and Apps menu command the bot registers, with its options, choices and default permission, in English (roadmap #64). The documentation site builds its command reference page from this file in each released tag. Regenerate it with `npm run build && npm run commands:export` after changing a command; `tests/ci/command-export.test.ts` fails while it is out of date. It is not read at run time.

## Forum guides

`forum-guides/<topic>/` holds the Dune: Awakening guides the bot posts in its guide forums (`GUIDES_CHANNEL_ID`, `GAME_TIPS_CHANNEL_ID`, `BUILDS_CHANNEL_ID`, `CRAFTING_CHANNEL_ID`, `RESOURCES_CHANNEL_ID`). Each Markdown file is one forum post, posted in file-name order, and starts with a header:

```
---
title: Post title (100 characters at most)
tags: Up to four tags, comma separated
source: https://link-to-a-guide-it-is-based-on
updated: 2026-12-06 (game version 1.6.0)
---
```

`source:` may repeat. The file name without its number is the post's identity: keep it when editing so the bot edits the existing post instead of making a new one. Every file must parse and fit Discord (the forum guide test checks this). Write guides in your own words and keep them to the current game version.
