---
title: "Talk to the bot: ping it, /chat and /dune"
tags: AI, Commands
updated: 2026-12-06
---
The bot has its own chatbot. It runs on our server, not on an outside AI service, and it says so when it doesn't know something instead of guessing.

## Ways to ask
- **Ping it** in any channel: `@Arrakis Control is the server up?` A ping always gets a reply.
- **Reply** to one of its answers to keep going. "tell me more" gives the next best answer.
- **`/chat ask message:`** works anywhere. Turn on `private` so only you see the answer.
- **Just ask in chat.** When someone asks a question in a public channel and the bot is sure of the answer, it replies by itself after about 15 seconds, unless another member answers first.
- **In game:** start a map chat message with `Arrakis` (see *Live chat and the in-game AI*).

Its replies never ping anyone.

## What it knows
- the server FAQ and rules, and answers staff taught it
- answers members gave each other in public channels
- live things: next Coriolis storm, server status, your level, top Solari, item IDs
- **Dune: Awakening** facts (built in, plus the game wiki) and general web lookups
- "remind me in 10m to check the generator" sets a reminder for you

## `/dune`: quick game facts
`/dune topic:` shows the bot's built-in Dune: Awakening facts on vehicles, regions, the Coriolis storm, sandworms, spice, water and stillsuits, heat, shields, Solari, factions, the Landsraad and the five disciplines. Start typing to pick a topic. Add `private:True` to keep the answer to yourself.

## Your privacy
The bot learns questions and answers from public channels so it can help the next person. You can stop that:
- `/chat optout`: it stops learning from your messages and forgets what it learned from you.
- `/chat optin`: lets it learn from you again.
- `/chat mood`: see how it feels today. Being kind cheers it up; it never refuses to help either way.
