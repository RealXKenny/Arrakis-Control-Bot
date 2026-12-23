# Game knowledge snapshot

`awakening-wiki.json` is a snapshot of the [Dune: Awakening wiki](https://awakening.wiki): the title and opening text of each article, more of the longer articles for the AI model to read, (plus the short names that redirect to it, such as "Chapter 2" for "Update 1.2"). The chatbot reads it at startup as offline game knowledge (`src/modules/community/chatbot/gameWikiSnapshot.ts`), so game questions find an answer even when the live wiki is slow, down, or its search misses.

Rebuild it after a big game update:

```
node scripts/build-game-wiki-snapshot.mjs
```

(behind a proxy, run it with `NODE_USE_ENV_PROXY=1`). The script reads the wiki's public API slowly and only once per article batch.

The text comes from awakening.wiki and its contributors and is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). It is used here non-commercially, with this attribution, and this file and the snapshot stay under the same license. The bot does not show the text as its own work in a commercial product.
