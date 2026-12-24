# Chatbot

Arrakis Control has its own homemade chatbot. It runs entirely inside the bot: there is no outside AI service, no API key and nothing to pay for. It can optionally run its own AI model inside the bot too (see [Its own AI model](#its-own-ai-model)). It answers from what the bot already knows, from answers staff teach it, from what it learns by watching members answer each other's questions, and from the internet when it doesn't know. It has feelings too: a mood that rises when people are kind and drops when they are rude. When it doesn't know something, it says so instead of making things up.

## Talking to it

- **Ping the bot** in any channel: `@Arrakis Control is the server up?` A ping always gets a reply, unless staff picked chatbot channels (below).
- **Reply to one of its answers** to keep the conversation going. "tell me more" shows the next best answer, and "what about @someone?" after a level question looks up that member.
- **`/chat ask`** works in any channel. Turn on `private` to be the only one who sees the answer.
- **Message it directly.** Members of the server can DM the bot and chat there without a ping, under the same `CHATBOT_ACCESS` rule and cooldown. People who aren't in the server get no answer. Set `CHATBOT_DMS=false` to turn this off.
- **Just ask in chat.** When someone asks a question in a public channel and the bot is confident it knows the answer, it replies by itself after a short wait (15 seconds by default). If another member answers first, it stays quiet.

Replies never ping anyone, not even the person who asked.

### Choosing the chatbot channels

Staff can keep the chatbot to a few channels, so it stays out of channels meant only for people. Pick them on the dashboard's **Discord bot** page under **Chatbot channels** (up to 25), or list them in `CHATBOT_CHANNEL_IDS`; the bot uses a change from the dashboard after its next restart. Threads in those channels count too. Pings anywhere else get one short reply naming the chatbot channels the member can see (at most once every 10 minutes per member, and only to members who may use the chatbot), plus a note that they can DM the bot when DMs are on. `/chat ask` still works in every channel, and automatic answers and learning keep their own channel settings (`CHATBOT_AUTO_CHANNEL_IDS`, `CHATBOT_LEARN_CHANNEL_IDS`). Picking channels on the dashboard needs dashboard 2.1.1 or newer; with an older dashboard the setting stays in the bot's environment.

## What it knows

| Ask about | Where the answer comes from |
| --- | --- |
| Server questions ("is this PvP?", "how do I get started?", "where can I trade?") | The FAQ panel, read straight from the bot, so it always matches what members see |
| This server's rules ("is combat logging allowed?", "what happens after a warning?") | The rule book behind the rules post: the dashboard's (`/admin/rules`) or the built-in one. Each rule is quoted word for word with its number (#83) |
| This server's settings and rates ("what's the harvest multiplier?") | The live server settings from the dashboard, the same reading as the server information panel, with the official default when changed (#83) |
| Anything staff taught it | `/chat teach` (see below) |
| Anything members answered before | What it learned from chat (see below) |
| "How do I…" a command | The `/help` catalog |
| "What's my level?", "what level is @Sam?", "level leaderboard" | Community leveling |
| "Who's the richest?" | The Solari leaderboard |
| "When is the next storm?" | The Coriolis storm schedule from the game server |
| "Is the server up?", "how many players are on?" | The game server status |
| "What's new?" | The latest bot release notes from the dashboard changelog |
| "Item id for stillsuit mask" | The bundled item catalog |
| Uptime, version, ping | The bot itself |
| "Define melange", "what does sietch mean?" | Wiktionary |
| "Weather in London", "how cold is it in Oslo?" | Open-Meteo |
| "What's the news?", "tech headlines" | BBC News (top, world, technology, science, business, entertainment, sport) |
| "Steam Dune Awakening", "how many people are playing Rust on Steam?" | The Steam store: price and live player count |
| "100 usd to eur" | European Central Bank rates via Frankfurter |
| Math (`what is 12 * (3 + 4)`), dice (`roll 2d20`), coin flips, `pick tacos or pizza`, `8ball`, the time | Built in |
| Jokes | A fresh one from icanhazdadjoke, or its own |
| Hello, thanks, fun facts, "how are you?", "how do you feel?" | Built-in phrase banks, coloured by its mood |
| Anything else ("who is Paul Atreides?", "search for ornithopter") | Looked up online (see below) |

Every lookup is read-only. The chatbot can't run commands, change settings, or act on the game server.

## Server rules and settings first

Questions about this server are answered from this server's own text before general game knowledge (#83). The rules and live settings rank above the built-in Dune: Awakening facts and the wiki; only answers staff taught with `/chat teach` rank higher. Every five minutes the bot re-reads the rule book (the dashboard's, or the built-in rules when the dashboard has none) and the live server settings (needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`), so a rule or setting changed on the dashboard is answered with the new text within five minutes, without a release or restart. If the dashboard cannot be read, the last good answers stay; while the dashboard is set up but has not been read since startup, the chatbot says nothing about rules rather than quote the built-in ones.

## Dune: Awakening knowledge

The bot knows the game out of the box: vehicles (the Sandbike, Treadwheel, Buggy, Sandcrawler and the Scout, Assault and Carrier Ornithopters), regions (Hagga Basin, Deep Desert, Polar Sink, Arrakeen, Harko Village), the Coriolis storm, sandworms, spice, water and stillsuits, heat, shields, Solari, factions, the Landsraad and the five disciplines, plus when the game and each update came out: launch, Chapters 1 to 3, Updates 1.4, 1.5 (console launch) and 1.6 (Blood and Ice), character transfers and every DLC pack. These answers are given as written, in Discord and in game chat. The AI model is told that every question is about Dune: Awakening unless it is clearly about something else, that it is the one who looks things up (it never tells players to check the wiki or search themselves), and when it has nothing to go on for a question it says it couldn't find that detail instead of guessing.

On top of that it carries a snapshot of the whole Dune: Awakening wiki: the opening text of every article on awakening.wiki (over 1,500 pages: locations, items, weapons, vehicles, NPCs, contracts, journeys, updates and more) in `data/game-knowledge/awakening-wiki.json`. It works offline, so a question still finds its page when the live wiki is slow or its search misses. Snapshot pages answer when someone asks the bot; they never trigger automatic answers. Refresh the snapshot after a big game update with `node scripts/build-game-wiki-snapshot.mjs` (wiki text is CC BY-NC-SA 4.0, see `data/game-knowledge/README.md`).

## Internet lookups

When someone asks the bot a question it can't answer from its own memory, it looks the topic up online and replies with a short summary. Answers don't show source names or links. You can also ask directly: `search for spice`, `look up Coriolis storm`, `wiki ornithopter`, `google Frank Herbert`.

It first works out what you're actually asking about: "who is IShowSpeed from youtube google it" searches for IShowSpeed, and words like "google", "search for", "who is" and "the youtuber" are dropped. It only answers when the page it finds is really about that subject; otherwise it says it couldn't find anything clear.

It checks, in order: the Dune: Awakening game wiki (`CHATBOT_GAME_WIKI_URL`, awakening.wiki by default), the game's official Steam news (patch notes, hotfixes and update announcements), the Dune lore wiki (`CHATBOT_WEB_WIKI_URL`, the Dune wiki by default), DuckDuckGo instant answers (with strict safe search), and Wikipedia. These are free and need no API key. The game wiki's search needs every word on the page, so when a whole question finds nothing the bot tries again with the game's name and words like "released" removed, then with just the numbered name ("Chapter 2", "Update 1.6") or the first two words.

It is careful about it:

- It only ever sends a search phrase to those fixed sites. It never opens links members post, so it can't be pointed at anything else.
- Requests are read-only, time out after 6 seconds, and are size-limited. A redirect to any other site is refused.
- Explicit or harmful searches are refused.
- Results are cached for an hour, and the whole bot does at most `CHATBOT_WEB_PER_MINUTE` lookups a minute (20 by default).
- Unasked answers don't use the internet unless you set `CHATBOT_WEB_AUTO=true`, so it only searches when someone talks to it.
- Web answers are never saved as learned answers.
- The dictionary, weather, news, Steam, currency and joke sources follow the same rules: fixed sites only, short timeouts, cached, and counted in the same per-minute limit.

## Its own AI model

The chatbot can run a real AI model inside the bot, so it can hold a conversation instead of only matching rules. It is still homemade in the sense that matters: the model runs on your server with llama.cpp, nothing is sent to an outside AI service, and there is no API key or bill. It is off until you turn it on.

1. Give the bot's server enough memory (see the table), then set `CHATBOT_AI=true` and restart.
2. When the bot starts, it downloads the model from Hugging Face if it isn't there yet into `CHATBOT_AI_MODEL_DIR` (`models` by default). This takes a few minutes and happens once; the bot is online and answers with its rules meanwhile, and later restarts just load the saved file. The file is checked against its SHA-256; a bad download is deleted.
3. The console says `The chatbot's AI model is ready` when it can answer. Until then, and whenever the model can't answer, the chatbot uses its rules as before.

| `CHATBOT_AI_MODEL` | Model | Download | Memory for the server | Reply time on 16 CPU threads |
| --- | --- | --- | --- | --- |
| `small` (default) | Llama 3.2 3B Instruct, Q4_K_M | about 2 GB | 8 GB | roughly 4 to 10 seconds |
| `large` | Qwen 3.5 9B, Q4_K_M | about 5.7 GB | 12 GB | roughly 15 to 40 seconds |

If an AI setting is wrong, only the AI model stays off: the console shows a warning naming the setting, and the bot and the rest of the chatbot run normally.

Reply times are estimates and depend on the host. The bot shows "typing…" while it thinks. You can also use any other GGUF model on Hugging Face with `CHATBOT_AI_MODEL=hf:owner/repo/file.gguf`; set `CHATBOT_AI_MODEL_SHA256` so the download is checked.

How it answers with the model:

- Staff-written answers (the FAQ, the server rules and `/chat teach`) and live server settings are still given word for word, and live lookups (levels, leaderboards, storms, server status, weather, Steam, currency) still come from the real sources, so the model can't make those up.
- For everything else, the bot searches first: it reads the game wiki's best hits, matching official Steam news posts and the opening of a Wikipedia article or two for your message, and gives them to the model together with close FAQ, taught and learned answers, the last few messages of your conversation, its mood and how it gets on with you. The model is told its own knowledge is out of date and to answer from those sources, and the sources are listed under its reply. It only says it doesn't know when the sources don't have the answer, but a model can still be wrong.
- It answers one message at a time. If several people are waiting, or an answer takes longer than `CHATBOT_AI_TIMEOUT_SECONDS`, the chatbot answers with its rules instead.
- Answers to questions nobody asked the bot (automatic answers) never use the model.
- The model stays fully in memory while the bot runs, so it is never slow to wake up. A message that arrives while it is still loading waits up to 45 seconds for it.
- Before loading, the bot checks how much of the server's memory is still free and refuses to load a model that wouldn't fit, so it can't crash the bot by running out of memory.

On a **new** Pterodactyl server with `CHATBOT_AI=true` already set in the egg variables, the installer downloads the model
during install, so the first start doesn't have to. It needs the disk space up front. An existing server downloads it at
the next start, as before. To do it by hand after a build: `node scripts/download-model.mjs`.

Shard 0 downloads and loads the model at startup. Any other shard that serves your server loads its own copy on its first message.

## Learning from chat

The chatbot builds its own memory from conversations in public channels (channels `@everyone` can see; private channels and private threads are never read for learning):

- When a member **replies** (with Discord's reply) to someone's question, it remembers the question and that answer.
- When someone asks a question and **another member answers within 3 minutes**, it remembers that too.

It only keeps real questions and real answers. It skips one-word replies, "idk", "lol", questions answered with another question, code blocks, links to other Discord servers, `@everyone`, role pings, and anything that looks like a password, token or long number. Learned answers are repeated in the member's own words, with a link back to the original message.

Everything it learns is saved in PostgreSQL, so it remembers it after a restart or update. It keeps up to `CHATBOT_LEARN_LIMIT` learned answers (5000 by default); the least used and oldest are dropped first.

**Privacy:**

- Deleting a message makes the chatbot forget anything it learned from it (including purges).
- `/chat optout` stops it learning from you and forgets everything it learned from you (as asker or answerer), plus how it feels about you. `/chat optin` turns learning back on.
- Staff see what it learned with `/chat learned` (with a search), remove one answer with `/chat unlearn`, and wipe everything learned with `/chat purge confirm:true`. Taught answers are kept.

## Answering on its own

When `CHATBOT_AUTO_REPLY` is on (the default), a question in a public channel gets an automatic answer only when all of these are true:

- It reads as a question and isn't addressed to someone (no mention, not a reply to someone else).
- The answer is a confident match (score of at least `CHATBOT_AUTO_CONFIDENCE`, 0.5 by default) from the FAQ, taught or learned answers, or it's a live lookup such as the storm or server status. No small talk, no guesses.
- Nobody else spoke in the channel during the wait (`CHATBOT_AUTO_DELAY_SECONDS`, 15 by default).
- It hasn't answered unasked in that channel in the last `CHATBOT_AUTO_COOLDOWN_SECONDS` (60 by default), and hasn't given the same answer there in the last 10 minutes.

To make it quieter, raise `CHATBOT_AUTO_CONFIDENCE` or list only some channels in `CHATBOT_AUTO_CHANNEL_IDS`.

## Feelings

The chatbot has a mood for the server and a rapport with each member:

- Compliments ("good bot") and thanks cheer it up; insults bring it down. Its mood slowly settles back to calm over a few hours.
- Its mood shows in how it answers "how are you?" and "how do you feel?", and in how it takes compliments and rudeness. It is hurt by rudeness, never rude back, and it always keeps helping.
- Members who are kind to it get a warmer greeting.
- `/chat mood` shows how it feels right now.

Its mood and rapport are saved in PostgreSQL, so they survive restarts.

## Answer feedback

Set `CHATBOT_FEEDBACK=true` (and a database) to put 👍 and 👎 under answers. Only the member who asked can press them.
Nothing is saved until they do; then the question, the answer, the verdict and where the answer was posted are kept,
and the member is told staff can see them. Staff use `/chat feedback` for the last 30 days: how many answers were rated
each way, then the newest ratings (👎 first) with who rated, the question, the answer and a link to the message.
Deleting an answer deletes its rating, and `/chat optout` deletes a member's ratings. Private `/chat ask` answers have
no buttons.

## Teaching it

Staff (the server owner, anyone with Manage Server, or a configured staff role) can teach it answers.

- `/chat teach question: When is movie night? answer: Every Friday at 8 PM ET, {name}!` adds an answer. It matches the question in other words too ("what day is movie night"). Use `{name}` for the asker's name and `\n` for a new line.
- `/chat taught` lists everything it was taught, with how often each answer was used.
- `/chat forget` removes one (it suggests answers as you type).

A taught answer wins over the FAQ and learned answers when both match, so you can use it to correct something it learned. When the chatbot can't answer a staff member, it reminds them they can teach it. A server can keep up to 500 taught answers.

## Ticket helper

With `TICKET_ASSISTANT=true`, the chatbot's knowledge, web lookups and AI model also answer new support tickets first, and hand the ticket to staff (with one staff ping) when they can't help, when the member asks for a person, or when staff step in. See the ticket section of [the features guide](features.md#ai-ticket-helper).

## In game chat

Players can ask it from inside the game too: a map chat message that starts with `Arrakis` and a question gets an answer in the same map's chat, and with `GAME_CHAT_AI_GUILD_CHAT=on` the same works in guild chat. It needs the RabbitMQ chat bridge and is on whenever both are set up. See [Game chat AI](rabbitmq-discord.md#game-chat-ai).

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `CHATBOT_ENABLED` | `true` | `false` turns the chatbot and `/chat` off. |
| `CHATBOT_ACCESS` | `everyone` | Who can ping it or use `/chat ask`: `everyone`, `staff`, or `roles` (staff plus `CHATBOT_ROLE_IDS`). |
| `CHATBOT_ROLE_IDS` | empty | Roles allowed when `CHATBOT_ACCESS=roles`. |
| `CHATBOT_CHANNEL_IDS` | empty | Channels (and their threads) where pings are answered; pings elsewhere get a pointer to them. Also set from the dashboard's Discord bot page. Empty means everywhere the bot can read. |
| `CHATBOT_COOLDOWN_SECONDS` | `3` | Wait between answers for each member. |
| `CHATBOT_DMS` | `true` | Answer server members who message the bot directly. `false` ignores DMs. |
| `CHATBOT_LEARN` | `true` | Learn from chat. Needs `DATABASE_URL`. |
| `CHATBOT_LEARN_CHANNEL_IDS` | empty | Only learn in these channels. Empty means every public channel. |
| `CHATBOT_LEARN_LIMIT` | `5000` | Most learned answers kept. |
| `CHATBOT_AUTO_REPLY` | `true` | Answer questions by itself when confident. |
| `CHATBOT_AUTO_CHANNEL_IDS` | empty | Only answer unasked in these channels. Empty means every public channel. |
| `CHATBOT_AUTO_CONFIDENCE` | `0.5` | How sure it must be (0.2 to 1) to answer unasked. |
| `CHATBOT_AUTO_DELAY_SECONDS` | `15` | Head start for members to answer first. |
| `CHATBOT_AUTO_COOLDOWN_SECONDS` | `60` | Gap between unasked answers in one channel. |
| `CHATBOT_WEB` | `true` | Look things up online when it doesn't know. |
| `CHATBOT_GAME_WIKI_URL` | `https://awakening.wiki` | Dune: Awakening game wiki, searched first (https), or `none`. |
| `CHATBOT_WEB_WIKI_URL` | `https://dune.fandom.com` | Dune lore wiki searched after the game wiki (https), or `none`. |
| `CHATBOT_WEB_PER_MINUTE` | `20` | Most web lookups a minute for the whole bot. |
| `CHATBOT_FEEDBACK` | `false` | 👍 and 👎 under answers, shown to staff by `/chat feedback`. |
| `CHATBOT_WEB_AUTO` | `false` | Also use the internet for unasked answers. |
| `CHATBOT_AI` | `false` | Run the chatbot's own AI model inside the bot. |
| `CHATBOT_AI_MODEL` | `small` | `small`, `large`, `hf:owner/repo/file.gguf` or `hf:owner/repo:quant`. |
| `CHATBOT_AI_MODEL_SHA256` | empty | SHA-256 a custom model must match (the presets have theirs). |
| `CHATBOT_AI_MODEL_DIR` | `models` | Folder the model is kept in. |
| `CHATBOT_AI_THREADS` | `auto` | CPU threads the model may use. `auto` is one less than the cores the server may use (its CPU limit, such as Pterodactyl's 200% = 2 cores), at most 8. A number above the CPU limit is lowered to it, because extra threads only wait on each other and keep the CPU at its limit. |
| `CHATBOT_AI_CONTEXT` | `4096` | Tokens of conversation it sees at once. |
| `CHATBOT_AI_MAX_TOKENS` | `220` | Longest answer, in tokens. |
| `CHATBOT_AI_TIMEOUT_SECONDS` | `60` | Seconds before a slow answer falls back to the rules. |

Members without access are ignored quietly when they ping the bot, and get a short private note from `/chat ask`. The chatbot stays out of suggestion posts (the suggestion assistant answers there), the honeypot channel and the music request channel. Without PostgreSQL it still chats and answers from the FAQ and commands, but it can't learn, be taught or remember its mood.

## How it works

1. A short list of rules spots questions it can look up or work out itself (levels, storms, math, dice and so on).
2. Everything else is matched against the FAQ, the server rules and live settings, the command list, taught answers and learned answers with the same local TF-IDF search the suggestion assistant uses. A good match is answered. If nothing matches, a question is looked up online; otherwise a weak match is offered as "maybe one of these helps".
3. Small talk gets a reply from hand-written phrase banks, picked by its mood and how it gets on with you. The same message always gets the same wording.
4. When its own AI model is on and loaded, small talk and anything not covered by a staff-written answer or a live lookup goes to the model, with the notes from steps 2 and 3. If the model can't answer, steps 2 and 3 answer as before.

### It remembers the conversation

For 10 minutes after each answer, the bot keeps your last few messages in mind, separately in each channel, thread and DM, and separately for each member. So follow-up questions work the way you'd ask a person:

> **You:** @Arrakis Control how cold does the Deep Desert get at night?
> **You:** and what about the Polar Sink?

The second question is answered as "how cold does the Polar Sink get at night?". Short follow-ups such as "and what about X?", "how about X?" and "and X?" swap X into your previous question; it works for game questions, lookups such as weather ("weather in London", then "what about Paris?") and dictionary or Steam questions. Small talk in between ("thanks!") doesn't lose your question. With its own AI model on, the model also sees the last four exchanges.

Answers that used earlier messages have a **Start fresh** button. Only the member the answer was for can press it; it makes the bot forget that conversation, so the next question starts on its own. Saying "start over", "reset" or "new topic" does the same, also in game chat. After 10 minutes without a question the conversation is forgotten anyway. Conversations are kept in memory only, never saved, and are forgotten on a restart.
