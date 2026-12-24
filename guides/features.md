# Feature reference

Detailed behaviour, configuration and limits of each bot feature. The [README](../README.md) has the overview; [commands](commands.md) lists every command group.

## Dashboard links in chatbot answers

With `DASHBOARD_URL` set, a chatbot answer about the market, bank, casino, achievements, map, guilds, events, vehicles or bases ends with a link to that dashboard page. Answers in game chat have no link.

## PvP kill feed

With `PVP_FEED_CHANNEL_ID` set, the bot checks the Console's combat records every minute and posts who defeated whom. The Console reads deaths about every 30 seconds, so a kill appears within a couple of minutes. Kills older than ten minutes are never posted. It needs `DATABASE_URL`.

## Patch notes in the chatbot

The chatbot reads the three newest patch notes from Funcom's site, at most every six hours, and answers questions about them with a short extract and the article's link.

## Server queue

`/server queue` shows how many players are online against the server's slots (`SERVER_MAX_PLAYERS`, default 60) and says when it is full. The game does not publish a queue length, so none is shown.

## New Year countdown

With `NEW_YEAR_CHANNEL_ID` set, the bot posts the days left to the New Year once a day from December 26, at or after noon Eastern, and a greeting just after midnight New York time on January 1. It needs `DATABASE_URL`.

## Sound presets

`/music sound` changes how the music sounds: Normal, Bass boost, Clear highs, Nightcore, Slowed or 8D. It follows the same rules as `/music volume`, and returns to Normal when the bot restarts.

## Weekly AutoMod summary

With `AUTOMOD_SUMMARY_CHANNEL_ID` set to a private staff channel, the bot posts what AutoMod blocked, flagged and timed out in the last seven days, every Monday at or after 9:00 Eastern. It lists the most triggered rules and channels and members caught more than once, never the message text. It needs `DATABASE_URL` and View Audit Log.

## Languages

The bot answers each member in their own Discord language: English, German or French. Replies, buttons, menus, forms and autocomplete suggestions follow the language set in the member's Discord settings (User Settings → Language). Members using another language get the server's community language when that is German or French, and English otherwise. Slash command and option descriptions also show in German and French in Discord's command picker; command and option names stay English so `/help`, the guides and the chatbot keep matching them.

Posts the bot makes on its own (persistent panels such as rules, FAQ, roles, tickets, music and voice, storm alerts, and welcome and leave messages) are posted once in English with a **Translate · Übersetzen · Traduire** button. Pressing it shows that member a private copy of the post in their Discord language; text without a translation stays English. The bot control panel has no button, and a post that is already at Discord's component or text limit is left without one. Release posts, direct messages, picture cards other than the ones below (resource graphs, level-up and achievement cards) and the chatbot's own answers stay English. Set `BOT_TRANSLATIONS=false` to keep every reply in English.

### Images in your language

The pictures the bot draws use the same translations (#63). The `/level` rank card and leaderboard are drawn in the
language of the member who ran the command, the same language as the reply. Spice alert maps are public posts, so
their footer is drawn in the server's community language (Server Settings → Community → Server primary language),
and members use the post's Translate button for the text. Sector names, numbers and role names stay as they are;
numbers use the language's digit grouping (1.234 in German).

The bot carries its own fonts in `data/fonts/` (Noto Sans, SIL Open Font License), so translated headings and member
names in Japanese, Korean, Chinese, Cyrillic or accented Latin draw correctly even on hosts with no fonts of their own.
The Japanese, Korean and Chinese fonts are cut down to the translations plus each language's common characters (about
3,000 to 6,000 per language), which keeps them near 10 MB together; a rare character in a name falls back to the
host's own fonts. Every other image (banners, the player chart, server usage, level-up and achievement cards) uses
the bundled fonts too, but its text is still English.

### Pick your language (/language)

`/language language:<Automatic (follow Discord)|English|Deutsch|…>` sets the language Arrakis Control answers you in (#115), whatever your Discord is set to; without an option it shows your current choice. The choice is shared with the dashboard: it is stored as your dashboard account language (keyed by your Discord id, so you need not have signed in there), a signed-in dashboard page shows in it, and changing the **Language** menu at the bottom of any dashboard page changes what the bot answers in. **Automatic** removes it, so the bot follows your Discord language again and the dashboard your browser. The answer is private and already in the new language.

A picked language comes before your Discord language for replies, buttons and forms, for Translate, and for DMs. The bot reads every member's choice from the dashboard when it starts and every five minutes after (`GET /api/v1/bot/languages`), so a change on the dashboard reaches Discord within five minutes; a change with `/language` applies at once on the shard that answered and within five minutes on the others. If the dashboard cannot be reached the last list is kept. Members can change it ten times a minute. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1 (`POST /api/v1/bot/language`); `BOT_TRANSLATIONS=false` still keeps everything in English.

### Translate any message

Every message has a **Translate** entry in Discord's Apps menu (right-click or long-press the message → **Apps** → **Translate**; the entry shows as Übersetzen, Traduire and so on in the member's Discord language). It shows that member a private copy of the message in their Discord language, and nobody else sees it. Posts the bot wrote come from the translation catalog straight away. Other members' messages are translated by the chatbot's AI model (`CHATBOT_AI`), which can take a few seconds and may get some wording off; the same message in the same language is kept in memory, so the next member gets it at once. When the AI model is off, busy or still starting, the member gets a short note and an **Open in Google Translate** link instead (left out when the message is too long for a link). The bot never pings anyone in a translation. It works on messages, embeds and panels, but not on pictures or attachments.

Translations live in `src/shared/i18n/phrases/botPhraseRows.ts`, one row per English text with its German and French. Text that has no row is shown in English, so a missing row never breaks a reply.

## Support tickets

The ticket system is enabled when `DATABASE_URL` is configured. On startup, the bot creates and upgrades its ticket table and indexes automatically. Set `TICKET_PANEL_CHANNEL_ID` to the channel where members open tickets and `TICKET_CATEGORY_ID` to the category that should contain private ticket channels. Set `TICKET_TRANSCRIPT_CHANNEL_ID` to receive one persistent archive container per ticket with both `.txt` and structured `.json` records; the transcript is always retained in PostgreSQL. `DATABASE_SSL=true` enables TLS with certificate verification for hosted PostgreSQL services (`DATABASE_SSL_VERIFY=false` opts out for a trusted self-signed server). Ticket access is granted to the creator and any configured staff roles; members may have one active ticket per server. Configured staff can claim and release tickets, and the claimant is recorded as the handler. Other staff cannot close a claimed ticket until its handler releases it; closing an unclaimed ticket as staff automatically assigns the closer. The panel routes members through Account & Linking, Technical Support, Player Report, Guild & Community, Gameplay & Server, or General & Other. The selected category is stored with the full details, troubleshooting already attempted, and impact/urgency. When the Discord Adapter is available, linked Dune character identity and online status are recorded with the private ticket. Closing a ticket saves its conversation and attachment references, sends the creator a complete DM receipt with the transcript and review button, then deletes its Discord channel. Submitted ratings, resolution status, comments, and review timestamps are retained in PostgreSQL and update the original archive container and JSON record instead of creating a second message. Members who disable DMs cannot receive the receipt, but closure and database archival still complete.

### Transcripts on the dashboard

With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set (dashboard 2.1.1 or later, with Redis), a closed ticket's transcript is sent to the dashboard and the archive post in `TICKET_TRANSCRIPT_CHANNEL_ID` gets a **View transcript** button instead of the attached `.txt` file. The page (`/tickets/<id>/transcript`) needs a dashboard sign-in and opens only for the member who opened the ticket and dashboard moderators, administrators and owners; staff opening someone else's ticket is recorded in the dashboard audit log. The dashboard removes it after its `TICKET_TRANSCRIPT_RETENTION_DAYS` (default 365). The archive post still carries the `.json` record, and the transcript stays in the bot's PostgreSQL ticket table as before.

When the dashboard can't take it (not configured, older than 2.1.1, no Redis, unreachable, or a transcript over 7 MB), the text file is attached as before, and closing the ticket never waits on or fails because of the dashboard. The member's closing DM still carries their own copy of the transcript.

### Player reports

Members report cheaters, griefers and rule breakers in two ways: **Report a Player** in the ticket panel, or right-click a member → **Apps** → **Report player** (German *Spieler melden*, French *Signaler le joueur*), which fills in that member. The report form asks who (in-game character or Discord name), what happened, when and where, and optional evidence links; members can upload clips and screenshots in the private ticket afterwards. A report is a normal private ticket (one active ticket per member, same claim, close, transcript and review), stored with a row in `bot_player_reports` that the bot creates on start-up (no numbered migration, so rolling back still works).

The report card has two staff-only buttons, checked against the staff roles when pressed:

- **Combat log** privately shows the reported character's recorded PvP kills and deaths and the recent server-wide PvP kills they were part of, from the Console's combat history (`GET /api/players/combat`). The character is matched by exact name (case-insensitive), so check the spelling with the reporter if nothing shows. Controller ids are never shown.
- **Record verdict** asks for the outcome (Action taken, Warning given, No rule broken, Not enough evidence, Duplicate report) and an optional staff note. Each report gets one verdict. The bot posts a short line in the ticket that tells the reporter the outcome (never the note), sends the full verdict to the audit log channel (`DUNE_DISCORD_AUDIT_CHANNEL_ID`), and, with `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`, to the dashboard's audit log, where it also shows on the reported member's history when the report named a Discord member (dashboard 2.0.36 or later). A failed send is retried every 10 minutes.

Recording a verdict never punishes anyone. Apply timeouts, kicks or bans with `/moderation` or Discord as before; those reach the dashboard on their own.

### Ticket category staff roles and answer timers

Each ticket type can have its own staff team. Set a role for a type and that role can see that type's tickets and is pinged once when one opens:

| Ticket type | Setting |
|---|---|
| Account & Linking | `TICKET_ACCOUNT_LINKING_ROLE_ID` |
| Technical Support | `TICKET_TECHNICAL_SUPPORT_ROLE_ID` |
| Report a Player | `TICKET_PLAYER_REPORT_ROLE_ID` |
| Guild & Community | `TICKET_GUILD_COMMUNITY_ROLE_ID` |
| Gameplay & Server | `TICKET_GAMEPLAY_SERVER_ROLE_ID` |
| General & Other | `TICKET_GENERAL_OTHER_ROLE_ID` |

A type without its own role uses `TICKET_STAFF_ROLE_ID`; with neither, nobody is pinged, as before. The staff tiers (`MODERATOR_ROLE_ID` and the others) still see every ticket. While the AI ticket helper answers a ticket first, the type's role is pinged only when the helper hands it over, instead of `TICKET_ASSISTANT_STAFF_ROLE_IDS`.

Set `TICKET_WAIT_ALERT_MINUTES` (5 to 10080) and `TICKET_WAIT_ALERT_CHANNEL_ID` and the bot flags every ticket that has waited that long without a staff reply or claim, once, in that channel: "Ticket #12 (Technical Support) has waited 1 hour 30 minutes without a staff reply", with a link to the ticket and a ping for the type's role. The timer stops at the first message from a member with a staff role or the type's role (not the member who opened it) or when staff claim the ticket. Timers are kept in the `bot_ticket_waits` table, created on start, so a restart neither loses nor repeats an alert. Every setting here can also be picked on the dashboard's Discord bot page.

### AI ticket helper

Set `TICKET_ASSISTANT=true` and the bot answers a new ticket first, before staff. It reads the ticket form and replies in the ticket channel with an answer from the FAQ, staff-taught chatbot answers, the command list and web lookups, using the chatbot's own AI model when `CHATBOT_AI` is on (without the model it only answers from a strong FAQ or taught match, never guesses). Every answer has **Talk to staff** and **Solved, close ticket** buttons. It hands the ticket to staff when it isn't sure, when the member asks for a person in words ("talk to a human", "this didn't help", German and French too) or with the button, after `TICKET_ASSISTANT_MAX_REPLIES` answers (default 4), or when staff reply in the ticket or claim it. A hand-off pings `TICKET_ASSISTANT_STAFF_ROLE_IDS` (or every configured staff role) once, except when staff already joined, and marks the ticket card **Waiting for staff** with the reason. After that the helper never answers in that ticket again; the state is kept in the ticket table, so a restart doesn't wake it. Ticket types listed in `TICKET_ASSISTANT_SKIP_CATEGORIES` (player reports by default) go straight to staff. While the helper is on, the chatbot leaves ticket channels alone. The helper needs the chatbot (`CHATBOT_ENABLED`, on by default) for its knowledge; with the chatbot off it hands every ticket to staff.

Ticket transcripts require the Discord **Message Content Intent**. Enable it for the bot application in the Discord Developer Portal; the runtime now requests both `GuildMessages` and `MessageContent` gateway intents.

## Message archive and edit/delete logs

When `DATABASE_URL` is configured, every new guild message is archived in PostgreSQL with its author, channel, text, attachments, embeds, components, stickers, reply reference, flags, webhook identity, and Discord timestamps. Edits preserve before-and-after revisions, while deletions mark the stored message instead of removing its content. Individual edits, deletes, and bulk deletes are reported to `ACTIVITY_LOG_CHANNEL_ID`; generated log cards disable mentions and recover content from the database when Discord emits only a partial uncached message. Discord's message-delete event does not reliably include the person who performed the deletion, so the bot records the deleted message and its author without guessing the deletion actor. Staff can search these deletions and edits with `/moderation message-log` (see [Deleted and edited message log](#deleted-and-edited-message-log)).

## Staff applications

Configure `STAFF_APPLICATION_PANEL_CHANNEL_ID` and the private `STAFF_APPLICATION_REVIEW_CHANNEL_ID` together to enable the application system. Members complete a five-question Discord form; leadership receives a private review card with accept and deny controls. `STAFF_APPLICATION_REVIEWER_ROLE_ID` can grant review access in addition to the existing staff roles and server administrators. Optional pending and accepted roles are managed automatically, decisions are sent to the applicant by DM when possible, and `STAFF_APPLICATION_COOLDOWN_DAYS` controls reapplication timing. Applications and decisions are stored in PostgreSQL, so `DATABASE_URL` is required. See the [staff application setup guide](staff-applications.md).

## Community leveling

Community leveling is enabled automatically when `DATABASE_URL` is configured; set `LEVELING_ENABLED=false` to turn it off. Meaningful guild messages earn a variable 8–25 base XP based on their length, vocabulary, attachments, and reply context. An atomic short anti-spam window and recent-message fingerprint check prevent rapid or repeated farming without imposing a one-minute reward lock. Members also earn 15 XP per minute in a non-AFK voice channel when at least two eligible human members are participating; bots and members who are muted, deafened (by themselves or the server) or suppressed earn nothing and do not count as company (#125). Listeners who are server-muted in the Music Lounge therefore earn no voice XP there. Message and voice protections are stored independently in PostgreSQL.

`/achievements` also shows a board of secret achievements (#127). They stay `???` until you find one, with how many members have found each; they are announced like other achievements and pay no reward.

`/level card color` changes the color of your own rank card (#126): Arrakis blue (the default), Spice orange, Sietch sand, Oasis teal or Harkonnen red. Everyone who views your card sees that color.

Level thresholds use a demanding `250 × level²` cumulative XP curve, so every promotion requires more activity than the last. The highest earned tier role is assigned automatically at milestone levels 1, 10, 20, 30, 40, 50, 60, and 70: **Arrakis Wanderer**, **Sietch Dweller**, **Desert Survivor**, **Sand Warrior**, **Spice Hunter**, **Fremen Initiate**, **Desert Master**, and **Chosen of Arrakis**. Create those roles in Discord, place their IDs in the eight `LEVEL_ROLE_*_ID` entries in `.env`, then restart the bot. An administrator with Manage Server can run `/level roles status` to inspect configuration, existence, and hierarchy. Keep all level roles below the bot's highest role and grant the bot Manage Roles.

Server boosters always earn 2× message and voice XP. Manage Server administrators can schedule a persistent server-wide 2× window with `/level event schedule duration-minutes:<15–10080> [starts-at:<ISO date/time>]`, inspect it with `/level event status`, and cancel it with `/level event stop`. Booster and event bonuses stack multiplicatively for 4× XP. The optional start time may be up to 30 days ahead; omitting it starts the event immediately.

Set `LEVEL_ANNOUNCEMENT_CHANNEL_ID` to the one server channel that should receive every progression celebration. Level-ups use a modern gradient banner and a plain “Level up” message whether the final XP came from chat or voice. Achievements use their own custom artwork: copper spice trails for **King of Spam** at 100/500/2,000 rewarded messages, moonlit cyan resonance for **Voice of the Sietch** at 60/300/1,200 rewarded voice minutes, and a violet celestial path for **Path of the Kwisatz** at levels 5/25/50. Each track awards Bronze, Silver, and Gold once; unlocks are stored atomically so restarts and multiple shards cannot announce the same achievement twice. With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, each unlock is also reported to the dashboard (dashboard 2.0.36 or later, `POST /api/v1/bot/achievements`), which pays the achievement's Solaris reward into the member's player bank once (Bronze, Silver and Gold are the dashboard's reward tiers 1 to 3, `ACHIEVEMENT_TIER_REWARDS`); the announcement then says it was paid, or that it waits on the dashboard's Achievements page while the bank is closed. Amounts are set on the dashboard only.

Use `/level rank` to view the avatar-backed profile card with a member's tier, server rank, message/voice activity, current multiplier, progress, and XP. `/level leaderboard` uses its own night-desert artwork to render the server's top ten as a separate themed image with member avatars, tiers, levels, and XP. `/achievements` shows recorded Bronze, Silver, and Gold unlocks and progress for yourself or another member. Leveling uses the existing Message Content and Voice States intents and creates or upgrades its tables automatically; no manual SQL is required.

## Self-assignable roles

Set `ROLE_PANEL_CHANNEL_ID` to publish the self-assignable role panel. The panel builds itself from the roles it is given and is edited in place whenever that list changes:

- **Built-in roles.** The `ROLE_*_ID` values from `.env.example` fill the Playstyle, Factions and Notifications groups, as before. They are all optional.
- **Roles staff add.** `/roles add role:<role> group:<name>` puts any role on the panel (needs `DATABASE_URL`). `group` picks an existing group or starts a new one, and the optional `emoji` and `description` show beside the role in its menu. Running it again for the same role changes its group, emoji or description, which also works for built-in roles. With `min-level`, only members at that community level or higher can pick the role; a member who already has it keeps it. `/roles remove` takes a role off the panel (a built-in role stays off until it is added again; members keep the role until they change their choice), `/roles list` shows every group with its roles and any role that can't be shown and why, and `/roles refresh` rebuilds the post now. All four are private, need Manage Roles (checked again when the command runs) and are hidden from members without it by default.

The panel has one menu per group. A member's choice in a group replaces their roles from that group only, and each menu has a "No … roles" option that clears the group. **My roles** privately lists the member's panel roles by group and **Clear all roles** removes every panel role. The allowed roles are read again on every click, so an old menu can never grant a role that was taken off.

The menus show each role's current Discord name, so renaming a role in Server Settings updates the panel a few seconds later; deleting a role or moving the bot's own role does too. A role is left off the panel (and named under "Not shown" in `/roles list`) when it no longer exists, belongs to an integration or bot, is a configured staff role, has moderation or management permissions (such as Administrator, Manage Roles, Kick or Ban Members), or sits above the bot's highest role. `/roles add` refuses those roles, and roles above the highest role of the person adding them unless they own the server. The panel holds up to 8 groups, 24 roles per group and 70 roles in total; role descriptions are left out of the menus when the post would pass Discord's text limit.

The bot must have Manage Roles and a role above the roles it assigns. Panel roles added with `/roles` are stored in the `bot_self_roles` table, which the bot creates on its own.

## Guild roles

With `GUILD_ROLES=on`, members whose linked character is in an in-game guild get a Discord role named after that guild, and lose it when they leave the guild, unlink or switch to another guild. The bot creates a role the first time a guild with at least `GUILD_ROLES_MIN_MEMBERS` (default 3) members on its roster has a linked member in Discord, renames it when the guild is renamed, and deletes it when the guild shrinks below the minimum, disbands or has nobody left in Discord. New roles have no permissions and are not mentionable.

### How the guild roles look

The guild roles follow the server's role style:

- **Names:** `🛡️・Sand Walkers`, the guild's name after `GUILD_ROLES_EMOJI` (default 🛡️) and the `・` separator the server's other roles use. `GUILD_ROLES_EMOJI=none` names them after the guild alone. Roles made before this are renamed on the next updates.
- **Colours:** each guild gets its own two-colour gradient, picked from its name, so the same guild keeps the same colours across restarts and a renamed guild gets new ones. Discord shows gradients only on servers with Boost Level 2 or higher; elsewhere the role gets the first colour as a solid colour. A colour staff pick by hand is kept until the guild is renamed.
- **Icons:** on servers with role icons, each guild role gets a medallion in its colour with the guild's initials. A role that already has an icon keeps it.
- **Divider and order:** the bot makes one divider role, `───・🛡️ GUILDS・───` (`GUILD_ROLES_DIVIDER`), like the server's `───・🚩 FACTIONS・───` dividers, and keeps the guild roles A–Z directly below it (case and accents ignored). A new divider starts at the bottom of the role list: drag it to where the section belongs and the guild roles follow on the next update. The bot never renames or moves the divider or any role that is not a guild role, so staff can restyle the divider freely. If the divider is deleted, the next update makes it again; `GUILD_ROLES_DIVIDER=none` makes no divider and sorts the guild roles A–Z in the places they already hold.

Sorting needs the bot's own role above the divider and the guild roles; when it is not, the log says so and the order is left as it is. The divider is recorded in the `bot_guild_layout` table (created on startup) and deleted with the guild roles when they are turned off or removed.

It runs on the first shard every `GUILD_ROLES_REFRESH_MINUTES` (default 5, 2 to 10), so a guild change reaches Discord within 10 minutes. Each update reads every guild and roster fresh from the game server; when any of that cannot be read the update changes nothing, so a server outage never strips roles. Player links come from the Discord Adapter one member at a time and are kept for 30 minutes; each update checks at most 150 members (members never checked first), so a new link can take a little longer to show on a large server. A member whose link could not be read keeps their roles until it can. Each update makes at most 10 role changes and 100 member changes; the rest follow on the next one.

Only roles the bot made are touched: they are recorded in the `bot_guild_roles` table (created on startup), never matched by name, so a staff role called the same as a guild is safe. A guild role put on the self-assignable panel is taken back from members who are not in the guild on the next update.

Staff with Manage Roles use `/roles guilds`:

- `action:Show status` shows whether guild roles are on for the server, the smallest guild that gets a role and the last update.
- `action:Turn on` turns them back on and updates right away.
- `action:Turn off and delete the roles` turns them off for the server and deletes every role the bot made.
- `action:Update now` runs an update now.
- `min-members:` (1 to 200) changes the smallest guild that gets a role, with any action.

With `GUILD_CHAT_CHANNELS=on` each guild role also gets a private channel for that guild's game chat, see [Guild chat channels](rabbitmq-discord.md#guild-chat-channels).

Staff choices are stored in `bot_guild_role_settings` and win over the `GUILD_ROLES_MIN_MEMBERS` default. `GUILD_ROLES=remove` deletes every role the bot made at the next start and then stops; `off` (the default) never runs. Needs `DATABASE_URL`, the Discord Adapter (`ADAPTER_TOKEN`), the Manage Roles permission with the bot's role above the guild roles, and the server members intent. **Rollback:** an older release ignores these tables; delete the guild roles and the divider in Discord (or run `GUILD_ROLES=remove` once first), then `DROP TABLE bot_guild_roles, bot_guild_role_settings, bot_guild_layout;`.

## Faction roles

With `FACTION_ROLES=on`, linked members get an **Atreides** or **Harkonnen** role for the House they have more reputation with (#71). It is the same rule as the faction bar in `/factions` and on the dashboard: the reputation each character has with each House, read from the game server's `GET /api/players/{id}/factions`; no reputation or an even split is neutral and gets no role. When a member's reputation tips the other way, their role changes on a later update. Members who unlink lose the role.

The bot creates the two roles itself, in the faction bar's colours, and only ever gives, takes or deletes those two (recorded in `bot_faction_roles`, never found by name). Staff can rename them, recolour them or move them in the role list; the bot keeps using them. If one is deleted in Discord, the bot creates it again on the next update.

Members choose whether to show theirs: `/factions role:Hide my faction role` takes it away at once and keeps it away, and `/factions role:Show my faction role` reads their faction fresh and gives it back. The choice is kept per server (`bot_faction_role_hidden`).

Updates run on the first shard every `FACTION_ROLES_REFRESH_MINUTES` (default 10, 5 to 60). Each update reads at most 150 player links from the Discord Adapter (kept 30 minutes) and at most 150 faction standings from the game server (kept 15 minutes), oldest first, four at a time, so a large server is covered over a few updates. A link or standing that cannot be read leaves that member's role as it is, so an outage never strips roles. At most 100 member changes are made per update; the rest follow on the next one. It needs `DATABASE_URL`, the Discord Adapter, the game server API, the **Manage Roles** permission (with the bot's own role above the two faction roles) and the server members intent.

Staff with Manage Roles use `/roles factions action:<status|on|off|sync>`: **Turn off and delete the roles** deletes both roles for this server and stores the choice in `bot_faction_role_settings`, **Turn on** creates them again, and **Update now** runs an update straight away. `FACTION_ROLES=remove` deletes both roles at the next start and then stops; `off` never runs and leaves existing roles alone. To roll back, set `FACTION_ROLES=remove`, restart once, then set `off`.

## Automatic member verification

With `VERIFIED_MEMBER_ROLE_ID` set, every member gets that role as soon as they join; there is no captcha or button to press. If the server uses Discord's own rules screen (membership screening), the role follows as soon as the member accepts it. On every start the bot also gives the role to members who don't have it yet (bots are skipped), one at a time, and stops with one warning if Discord refuses, so a missing **Manage Roles** permission or a bot role below the verified role is logged once instead of per member. The old "Verify Your Membership" captcha panel in `VERIFY_CHANNEL_ID` is deleted on the next start; only the bot's own panel message is removed.

## Welcome DM

When someone joins, the bot sends them a short DM with quick-start buttons: **Link your character** (opens the link panel channel, `LINK_PANEL_CHANNEL_ID`), **Pick your roles** (`ROLE_PANEL_CHANNEL_ID`) and **Start here** (the pinned Start here post in the how-to forum, else `HOW_TO_CHANNEL_ID`, else `FAQ_PANEL_CHANNEL_ID`). A button whose channel isn't set is left out, and with none set no DM is sent.

- **Language:** the DM is written in the member's language: the one they picked on the dashboard, else the language their Discord was in the last time they used the bot (an account that was here before), else the server's language.
- **Turning it off:** the DM has a **Don't send welcome DMs to this account again** button. It's kept for that Discord account, so an alt account that turns it off once never gets the DM on later joins. **Turn welcome DMs back on** undoes it.
- **Not sent** to bots, to members raid mode is holding, to an account that already got one in the last 24 hours (a quick leave and rejoin), or when the member's DMs are closed (logged at info, not retried).
- Needs `DATABASE_URL` (table `bot_welcome_dms`, created on start). `WELCOME_DM=off` turns it off. The welcome post in `WELCOME_CHANNEL_ID` is unchanged.

## Sticky notes

A sticky note is a short bot card that stays at the bottom of a text channel. After members write there, the bot posts the note again at the bottom and deletes its previous copy, so the channel always ends with it. Staff with **Manage Messages** manage them with `/sticky` (checked again when the command runs; every reply is private):

- `/sticky set channel:<channel> [preset] [text] [after] [ends]` adds or changes a channel's note and posts it right away. `preset` offers ready-made texts for common channels (general, introductions, in-game chat, off-topic, bot commands, Deep Desert, PvP, PvE, faction talk, guild politics, alliances, war room, community events); `text` is your own, up to 1,500 characters, with `\n` for a new line. In either, `{#channel-name}` becomes a link to the channel with that name (an emoji prefix such as `💬・general` still matches) or plain `#channel-name` when there is none, so no channel IDs are written into the text. `after` is how many member messages it takes before the note moves (1 to 50, default 4). `ends` is optional: a delay such as `3d` or `2w`, or a date such as `12-31 6pm` (Eastern time, noon when no time is given), up to a year ahead. At that time the bot removes the note and deletes its last copy, checking once a minute and on start, so a note that ended while the bot was off goes as soon as it is back. `ends:never` takes an end date off; leaving `ends` out keeps the one the note has. `/sticky list` shows each note's end.
- `/sticky setup` gives every text channel named like a preset (for example `💬・general`, `🏜️・deep-desert`, `🏛️・faction-talk`) its ready-made note in one go, at the default `after` of 4. Channels that already have a note keep it, and a preset whose name fits more than one channel is skipped.
- `/sticky remove channel:<channel>` removes the note and deletes its message. `/sticky list` shows every note, `/sticky refresh channel:<channel>` moves one to the bottom now.

To avoid spam and rate limits the note moves only after `after` member messages, once the channel has been quiet for 15 seconds (or after 2 minutes in a channel that never goes quiet), and never more than once a minute per channel: at most one send and one delete a minute. Bots, webhooks (relayed game chat), system messages and the honeypot channel never count. The new copy is posted before the old one is deleted. Notes and the ID of each current copy are kept in PostgreSQL (`bot_sticky_messages`), so `DATABASE_URL` is required and a restart deletes the right old copy. Notes never ping anyone. Don't put a note in a channel whose bot panel should stay the last message (link account, base import, role or ticket panels), in log or announcement channels, or in forums.

## Discord ↔ game chat over RabbitMQ

See the [complete RabbitMQ ↔ Discord setup guide](rabbitmq-discord.md) for remote-broker setup, TLS, authentication, database personas, seven-map routing and troubleshooting. The optional bridge supports one shared Discord channel or separate channels per map, plus opt-in, receive-only proximity chat. Staff choose per channel whether it shows map chat and proximity chat and whether it sends to the game with `/server chat-relay`, see [Choosing which chats each channel relays](rabbitmq-discord.md#choosing-which-chats-each-channel-relays). Staff can also send one message to every map's game chat at once with `/server broadcast` (#139): it is previewed first, sent only after a **Send to game chat** press, and logged; see [Staff broadcasts to every game chat](rabbitmq-discord.md#staff-broadcasts-to-every-game-chat).

## Join-to-create voice rooms

Configure `DATABASE_URL`, restart the bot, then run `/voice setup join:<voice channel> category:<category> panel:<text channel>` with **Manage Server** permission. Members joining the trigger receive a personal voice room; controls work only for the creator while inside their own room. Ownership and setup survive restarts, and empty rooms are automatically removed. Staff can add squad templates with `/voice templates` (such as Duo, Squad of 4 or Raid of 10): joining a template's channel makes a room named after it with the player limit already set.

See the [voice-room setup and control guide](voice-rooms.md) for permissions, commands, panel controls, and recovery behavior.

## Lavalink music lounge

Set `DATABASE_URL` and the optional `LAVALINK_URL`, `LAVALINK_PASSWORD`, and music channel values from `.env.example` to enable a permanent music voice channel. `MUSIC_IDLE_PLAYLIST_URL` plays a separate waiting-music album whenever the request queue is empty; member requests take priority immediately and the idle rotation is never persisted as a user's song. When a member leaves the music voice channel, their playing and queued requests are removed while other members' songs remain. The bot accepts Spotify, Apple Music, Deezer and traditional song links, and ranks searches for clean title/artist matches. The supplied LavaSrc profile searches Spotify metadata, mirrors playback through SoundCloud, and uses quality-focused encoding and buffering settings. The public panel and grouped `/music` commands provide queue controls, player-style progress and lyrics; queue checkpoints persist in PostgreSQL for restart recovery. See the [music setup guide](music.md).

## Poker Activity

`/poker` opens Arrakis Hold'em, a play-money Texas Hold'em table for up to four players that runs as a Discord Activity inside the channel. A player without a second person can add AI opponents from the table. Chips have no value and are never Solari. The game is served by the Arrakis Control Dashboard; the bot only asks Discord to launch it, so the bot needs no new configuration or open ports. Setup is in [guides/poker.md](poker.md).

## Weekly Coriolis storm panel

Set `STORM_CHANNEL_ID` in `.env` to enable one persistent Coriolis storm panel with a modern banner, the current stage, every stage's time, and live Discord countdowns. Every minute, the bot reads `coriolisNextCycleAt` from `GET /api/map/markers`: that is the cycle boundary, when the Deep Desert is wiped and re-rolled. The stages are worked back from it with the game's own default lengths (`SandStormConfig` in UserGame.ini):

| Stage | Starts | What happens |
|---|---|---|
| Warning | 16 h 1 min before the wipe | Communinet alert and strong winds; last chance to evacuate (6 hours) |
| Build-up | 10 h 1 min before the wipe | The storm forms and the map starts to reshape (about 9 hours) |
| Peak | 1 h 1 min before the wipe | The storm sweeps the Deep Desert |
| Wipe and reset | The cycle boundary | Deep Desert structures, vehicles, containers and loot are wiped; spice fields, resource nodes and points of interest move |
| Post-storm | Up to 6 hours after the wipe | The panel says the Deep Desert is fresh, then counts down to the next storm |

The panel also lists what the storm wipes and what stays safe (character, skills, Hagga Basin bases and anything stored outside the Deep Desert). When the Console reports no cycle, can't be reached, or reports one that has passed, the bot uses the weekly schedule in `STORM_FALLBACK_SCHEDULE` (written in UTC and shown in New York time; default `tue 10:00`, official North America; Europe is `tue 05:00`; `off` turns the fallback off) and says so on the panel. The panel is edited in place whenever the cycle or stage changes.

The Console API key needs read access to the `map` namespace. The bot accepts an ISO timestamp, Unix seconds, or Unix milliseconds from the API. When the reported cycle has passed, the panel shows the post-storm stage and the fallback schedule until the Console reports the next cycle.

Users can also run `/storm` at any time to see the same panel with its stages. This command works independently of `STORM_CHANNEL_ID`.

### Storm alerts

Set `STORM_ALERT_ROLE_ID` to a role and the bot pings it once in the storm channel `STORM_ALERT_MINUTES` before each storm starts building up (default 60, from 5 to 720). Give up to three times separated by commas, such as `60,10`, for a first and a last warning; a bot that starts late only sends the latest warning that is due. The storm panel and `/storm` then show a **Storm alerts** button that gives or removes the role, so members choose for themselves. Each warning is a card with the storm banner, when the storm arrives and when the Deep Desert is wiped (full date and time plus a countdown), what to do, and its own **Storm alerts** button. Once the storm has arrived the bot edits the card to past tense with fixed times, so an old warning never reads "arrives 7 days ago"; plain-text warnings from older versions are edited the same way. The bot checks for such warnings at start and once when each storm arrives. Each warning is sent once, even across restarts, and the previous alert message is removed when a new one is posted. The bot needs Manage Roles with its own role above the alert role. A wrong value in either setting turns only the alerts off, with a warning in the console; the panel keeps working. This is the only mention the storm feature ever sends.

Configure `DATABASE_URL` and grant View Channel, Read Message History, Send Messages, Attach Files, and Embed Links in the destination. The first publication imports the oldest recognized bot storm panel and removes duplicate bot storm announcements; subsequent checks fetch its saved PostgreSQL message ID directly. Other messages are preserved. Initial discovery is limited to 10,000 messages and pauses publication if that limit is exceeded. Failed database access, reads, edits, or sends retry on the next minute. Only shard 0 publishes, and a database lock prevents concurrent panel publication across deployments sharing the same database. No everyone mentions are sent, and the only role mention is the optional storm alert below. Restart after changing configuration. Leaving `STORM_CHANNEL_ID` unset disables the feature.

### Storm reminders by DM

Members who would rather not be pinged in a channel can get a private reminder instead. The storm panel and `/storm` show a **DM reminders** button; it opens a private picker where a member chooses one or two times before each storm: 10 or 30 minutes, or 1, 2, 3, 6, 12 or 24 hours. The bot DMs them that long before the storm starts building up (the same moment the storm alert counts down to), with when the storm arrives and when the Deep Desert is wiped as Discord timestamps in their own time zone, and what to get out. The DM is in the member's Discord language. **Turn off DM reminders** in the same picker removes them.

Each reminder is sent once per storm, even across restarts. A bot that was down through the first of two times sends only the closer one, like the role ping. Members who switched storm DMs off in `/notify` or the dashboard keep their chosen times but get nothing until they switch them back on, and the picker says so. A member whose DMs are closed is skipped without retrying. Reminders work with or without `STORM_CHANNEL_ID` and `STORM_ALERT_ROLE_ID`, and members can use both. They need `DATABASE_URL` (tables `bot_storm_reminders` and `bot_storm_reminder_claims`, created on start); without it the button is not shown. Only shard 0 sends them.

### Storm countdown channel

Set `STORM_COUNTDOWN_CHANNEL_ID` to a channel (a locked voice channel at the top of the server works well) and the bot renames it to the time left before the next Coriolis storm, such as "🌪️ Storm in 2d 4h" until the build-up starts, "🌪️ Storm now, wipe in 5h" until the Deep Desert is wiped, and "🌪️ Deep Desert reset" for a few hours after it. Discord allows a bot two renames per channel every 10 minutes, so the name is checked every 10 minutes, rounded up to the next 10 minutes, and only changed when the text is different. The name follows the server's primary language. The bot needs Manage Channels on that channel. Only shard 0 renames it, and a wrong value turns only this feature off, with a warning in the console.

### Server reboot alerts

Set `REBOOT_ALERT_ROLE_ID` to a role and the bot pings it before each daily server reboot, in `REBOOT_ALERT_CHANNEL_ID` (empty uses `STORM_CHANNEL_ID`). The reboot time comes from `REBOOT_SCHEDULE` as `HH:MM` and a time zone name (default `04:00 America/New_York`, daylight saving followed), because the Console's restart schedule endpoint only returns raw command output. Pings go out `REBOOT_ALERT_MINUTES` before the reboot (default `30,5`, up to three times from 1 to 720). The reboot on `REBOOT_WIPE_DAY` (default `tue`, `off` for none) also wipes the Deep Desert, so its ping tells members to get their vehicles and loot out; the weekly Coriolis wipe keeps its own storm alerts above. Each ping is a card with a banner (the storm artwork on the wipe reboot), the reboot time, the usual downtime, what to do and a **Reboot alerts** button that gives or removes the role, so members opt in or out themselves. After the reboot the card is edited to past tense with a fixed time, like storm warnings. Like storm alerts, each warning is sent once even across restarts, a bot that starts late only sends the latest warning due, and the previous reboot ping is removed when the next one is posted. The bot needs Manage Roles with its own role above the alert role, plus View Channel, Read Message History and Send Messages in the channel. Only shard 0 pings, and a wrong value turns only reboot alerts off, with a warning in the console.

### Game chat warnings

With the Discord ↔ game chat bridge on (`RABBITMQ_URL` and `CHAT_BRIDGE_ROUTES`), every storm and reboot ping is also said in game chat by **Arrakis Control**, in every map listed in `CHAT_BRIDGE_ROUTES`, at the same moment the Discord ping goes out. Game chat shows plain text, so the time is relative, for example "Server reboot in 30 minutes" or "Coriolis storm warning: the storm arrives in 1 hour. Head for shelter; the Deep Desert is wiped in 1 hour 30 minutes". Because the line follows the Discord ping, it is sent once per warning even across restarts, and never for a warning Discord did not get; a kind therefore also needs its Discord alert (`STORM_ALERT_ROLE_ID`, `REBOOT_ALERT_ROLE_ID`).

`GAME_CHAT_WARNINGS` picks the kinds: empty sends all three, `off` sends none, or list the ones to keep (`storm`, `wipe`, `reboot`, such as `storm,reboot`). With `wipe` off the storm and wipe-day reboot lines leave the wipe out; with only `wipe` on, the bot says just the wipe time. A line the broker does not confirm is logged and not resent, so players never see it twice. The bot's own game chat lines are not copied back to the Discord bridge channel, since the Discord ping is already there. Only shard 0 sends storm and reboot pings, so the bridge's map routes need to be for a server on shard 0 (always the case with one Discord server).

### Deep Desert spice alerts

Set `SPICE_ALERT_ROLE_ID` to a role and the bot pings it when a new rich spice field blooms in the Deep Desert, in `SPICE_ALERT_CHANNEL_ID` (empty uses `STORM_CHANNEL_ID`). The fields come from the dashboard's `GET /api/v1/bot/spice` feed (dashboard 2.0.36 or later, so `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` are needed), which reads the Console's active spice fields; the bot checks it every two minutes. `SPICE_ALERT_SIZES` picks which size tiers ping (`large`, `medium`, `small`, comma-separated, default `large`). One ping per check is a card with a picture of the Deep Desert map: every sector with a new field lit up, and a close-up of the richest sector and its neighbours. It names the sector, size and PvP or PvE zone (rows A and B are PvE, as on the dashboard), when the field was spotted, and lists every new field by sector, richest sector first. A **Live map** button opens the dashboard's Deep Desert map when `DASHBOARD_URL` is set. The map is the game's own Deep Desert map, bundled as `data/images/deep-desert-map.jpg` (a copy of the dashboard's). Field positions are decoded by the Console and are not always exact, so the ping names sectors, not coordinates; the dashboard's live map shows the fields and a Spice by sector list. Fields that were already up when the bot started never ping, and a field missing from a reading for less than 30 minutes is not announced again. Each ping carries a **Spice alerts** button that gives or removes the role. The bot needs Manage Roles with its own role above the alert role, plus View Channel, Send Messages and Attach Files in the channel. Only shard 0 pings; a wrong value turns only spice alerts off, with a warning in the console, and an unreachable or older dashboard logs one warning until it answers again.

Set `SPICE_ALERT_QUIET_HOURS` (Eastern time, such as `23:00-07:00`, daylight saving followed) to stop the pings at night. New fields are still tracked; when the quiet hours end, the next check posts one summary card without a ping: how many fields bloomed overnight, their sectors, sizes and zones, when they were spotted and the map, then any field that is new right now gets its usual ping. Fields can fade before morning, so the card says to check the live map. The held fields live in memory, so a restart during the night drops them. Empty pings at any hour.

### Server health alerts

Set `HEALTH_ALERT_CHANNEL_ID` to a staff channel and the bot checks the Dune Console every minute (shard 0 only) and posts there when something is wrong, pinging `HEALTH_ALERT_ROLE_ID` if set. It reads `/api/server/status`, `/api/server/services` and `/api/server/performance` each minute and `/api/backups` every 15 minutes, so the bot's Console key needs read access to those routes. It reports:

- **Server not ready**: the Console's overall status is not `READY` for `HEALTH_ALERT_DOWN_MINUTES` (default 4), with the maps that are not ready.
- **Service down**: a service is exited, dead, restarting, paused or unhealthy for `HEALTH_ALERT_DOWN_MINUTES`. Names in `HEALTH_ALERT_IGNORE_SERVICES` (comma-separated) are never reported.
- **Console not answering**: the status, services and performance reads all fail for `HEALTH_ALERT_DOWN_MINUTES`.
- **High CPU** or **High memory**: at or above `HEALTH_ALERT_CPU_PERCENT` or `HEALTH_ALERT_MEMORY_PERCENT` (default 90) on every check for `HEALTH_ALERT_LOAD_MINUTES` (default 10), so short spikes are ignored.
- **Disk almost full**: at or above `HEALTH_ALERT_DISK_PERCENT` (default 90), at once.
- **Backups overdue**: the newest backup is older than `HEALTH_ALERT_BACKUP_HOURS` (default 26; `0` turns this off). The Console has no "backup failed" flag, so a missed scheduled backup shows up this way. An empty or unreadable backup list is not reported.

Problems found in the same check share one message, each problem is pinged once while it lasts, and one **Server health recovered** line (no ping) follows when it clears. A check whose Console read failed never counts as a recovery. Each message ends with a small `health-open` or `health-clear` line that the bot reads back from the channel after a restart, so a restart neither pings again nor forgets an open problem. Checks pause from the daily reboot (`REBOOT_SCHEDULE`) until `HEALTH_ALERT_REBOOT_QUIET_MINUTES` after it (default 20; `0` never pauses), so the nightly reboot is not reported. The bot needs View Channel, Read Message History and Send Messages in the channel. A wrong value turns only health alerts off, with a warning in the console.

The same alerts also cover the bot itself: when 95% of the last hour's commands (at least 20 of them) took longer than `HEALTH_ALERT_REPLY_P95_MS` (default 5000; `0` is off), or when `HEALTH_ALERT_BOT_MEMORY_MB` is set and the bot process uses more memory than that.

**Escalation.** When an alert is still open after `HEALTH_ALERT_ESCALATE_MINUTES` (default 15; `0` never escalates), the bot sends a DM about it to the Discord server's owner, or to the people in `HEALTH_ALERT_ESCALATE_USER_IDS` (up to 5 user IDs) when that is set. The DM lists the open problems with a link to the alert and is written in the reader's language. It is sent once per alert, and the channel gets a short **Still open after 15 minutes** note saying who got the DM (or that none could be sent). When the problem clears, the same people get a DM, and the **Server health recovered** post links each recovered problem to the alert that announced it. The note carries a small `health-escalated` line, so a restart doesn't send the DM again. The checks don't escalate during the reboot quiet window.

## Game guide forums

The bot fills your guide forums with full Dune: Awakening guides, written for this server and current to game version 1.6.0 (Blood and Ice). Set any of these to a **forum** channel:

| Setting | Forum | What it gets |
| --- | --- | --- |
| `GUIDES_CHANNEL_ID` | guides | Trials of Aql, the Polar Sink story, Testing Stations, class trainer quests, the Deep Desert, Landsraad, the Lasgun |
| `GAME_TIPS_CHANNEL_ID` | game-tips | survival, worms and storms, classes, fast travel, taxes, factions, storage, research, PvP, treasure, cold |
| `BUILDS_CHANNEL_ID` | builds | character builds, specializations and base building (where to build, power, circuits, moving, Deep Desert bases, building sets) |
| `CRAFTING_CHANNEL_ID` | crafting | augments, best weapons, armor and tools, recycling and every vehicle |
| `RESOURCES_CHANNEL_ID` | resources | water, spice, every ore, Polar Sink materials and where to farm each crafting component |
| `HOW_TO_CHANNEL_ID` | how-to | for members: how to use the bot and the dashboard (start here, linking your character, signing in, profile, leaderboards and prizes, Solaris and the casino, map, chat, the chatbot, reminders and storms, events, poker, levels, voice and music, tickets, suggestions, languages, a dashboard tour and every member command) |

Each guide is one forum post with steps, locations and numbers, split over several messages when it is long, and tagged (a topic tag such as **Guide** or **Resource** plus tags like **Quests** or **Farming**). The bot creates missing tags when it has Manage Channels; without it, posts are made untagged. A small line at the end credits the guide sites each post is based on; `GUIDE_SOURCES=off` hides it.

The how-to guides are written for members, not admins. They don't credit outside sites, and the guide scout never posts in that forum. `[text]({dashboard}/path)` in a guide links to that page of `DASHBOARD_URL` (plain text when it isn't set), and `{#SETTING|text}` mentions the channel in that `*_CHANNEL_ID` setting (such as `{#LINK_PANEL_CHANNEL_ID|the link-account channel}`), or shows the text when it isn't set; changing those settings edits the posts on the next start. A guide with `pinned: yes` in its header (the how-to "Start here") is pinned when it's posted, which needs Manage Threads.

The guides live in `data/forum-guides/<topic>/` as Markdown files, one per post, posted in file-name order. Edit a file and the bot edits its post on the next start; add a file and it posts it. A post a moderator deletes is never posted again. Needs `DATABASE_URL`, and the bot needs View Channel, Send Messages, Create Posts and Send Messages in Threads in each forum. Only shard 0 posts.

### New guides from the web

The guide scout keeps the forums growing. Every `GUIDE_SCOUT_HOURS` (default 6) it checks Method's Dune: Awakening guide list for guides it has not posted yet and posts a new one, tagged **New**, in the forum that fits (or the guides forum when that topic's forum isn't set). Guides the written posts already cover are skipped, and guides to events that are over (the Scourge event, CHOAM salvage rights) are left out.

- Every post is a **full guide** in the same style as the written ones: `##` sections, numbered steps, bullets and **bold** names and numbers, written by the chatbot's AI (`CHATBOT_AI`) in its own words from the page. The model writes it a part at a time (a few sections per request, so nothing is cut off) and the guide is only posted when every part came out; a page that fails three times is left out. Writing one takes the model a few minutes of CPU, so the AI writes one guide per check, the first check waits 20 minutes after the bot starts, and a write-up that fails to post is kept and posted next check instead of being written again. While the model is still loading, guides wait for it.
- Without the AI (`CHATBOT_AI` off, or `GUIDE_SCOUT_AI=off` to save CPU) the scout still keeps its list but posts nothing: it never posts a list of headings with a link.
- Link-only posts made by 2.0.19 and 2.0.20 are replaced on the next start: when a written guide covers the same page it takes the post over (rewritten in place in the same forum, or the old post is deleted when the guide lives in another forum), posts of event guides that are over are deleted (needs Manage Threads), and any other one is queued so the AI rewrites the post in place.

The scout only ever reads the guide site built into the bot, never a link someone posts. `GUIDE_SCOUT=off` turns it off and keeps the written guides.

## Dune patch notes

Set `DUNE_UPDATES_CHANNEL_ID` and the bot posts Funcom's patch notes for every new Dune: Awakening update there, in full, one thread per update named for it (such as "1.5.20.0 Patch Notes"):

- In a **forum** channel each update is its own forum post, the way the guide forums work, tagged **Patch notes** or **Test client**, plus a topic tag picked from the update's title so members can filter them: **Hotfix** for hotfixes, **Update** for any other update or patch notes, and **Chapter** when the title names a chapter (a chapter update gets both). The bot creates these five tags when it has Manage Channels (reusing tags with the same names). The first check after each start adds missing tags to the threads it posted before, reading Funcom's whole list for that, and never removes a tag staff added.
- In a **text or announcement** channel the bot posts the update's name with a link to Funcom's article, then starts a thread on that message holding the full notes.

The notes come from Funcom's own site, duneawakening.com: its articles tagged Patch Notes, read through the site's standard WordPress API every `PATCH_NOTES_CHECK_MINUTES` (5 to 1440, default 30; the first check is a minute after the bot starts). Headings, lists, bold text and links carry over; pictures and embedded video are left out, and long notes are split over several messages. The last message says when Funcom posted them and links to the article. The bot only ever reads that site.

- **Every past update:** a minute after each start the bot reads Funcom's whole patch notes history and posts every update it has not posted yet, oldest first, one thread every five seconds, so the channel holds the game's full history in order. That includes updates an older version of the bot skipped on its first start. So the channel still reads oldest to newest, a newer thread the bot posted earlier is posted again after the older ones and its old thread deleted, but only when nobody but the bot has written or reacted in it; a thread members replied to stays where it is. Set `PATCH_NOTES_BACKFILL=off` to post only Funcom's newest notes on the first start and only new updates after that (at most three per check).
- **Each update once:** every article the bot has seen is remembered in PostgreSQL, so a restart never posts one twice, and a thread a moderator deletes is not posted again.
- **Hotfixes:** Funcom adds hotfixes to the same article, so when an article changes the bot edits its thread in place and adds one short "Funcom updated these patch notes" line naming the new sections (such as **1.6.0.2 Hotfix**).
- **Public Test Client** notes are posted too; `PATCH_NOTES_TEST_CLIENT=off` leaves them out.

Needs `DATABASE_URL`. The bot needs View Channel, Send Messages and Send Messages in Threads, plus Create Posts in a forum or Create Public Threads in a text channel. Moving an older thread after the history needs Manage Threads (and Manage Messages in a text channel); without it the bot posts the update again and logs that the old thread must be deleted by hand.

## Dune: Awakening quick reference

`/dune topic:` shows the bot's built-in Dune: Awakening facts, the same ones the chatbot and the in-game **Arrakis** AI use: vehicles, regions, the Coriolis storm, sandworms, spice, water and stillsuits, heat, shields, Solari, factions, the Landsraad and the five disciplines. Start typing to pick a topic, or type a few words and the closest topic is shown. The answer is public unless `private` is set. The facts are in English, like the chatbot's answers; the rest of the reply follows the member's language.

## Giveaways

Staff (Manage Server, or any configured staff role) run giveaways with `/giveaway start prize: duration: [winners:] [channel:]`. The bot posts the prize, the end time, the host and an entry count with an **Enter** button; pressing it again leaves the giveaway. When time is up (checked every 30 seconds, by the shard that holds the server) the bot draws the winners at random, marks the post as ended and replies to it pinging the winners and the host. `/giveaway end id:` ends one early, `/giveaway reroll id: [winner:]` replaces one winner or draws one more (see entry rules and rerolls below), and `/giveaway list` shows the running ones. A server can run up to 25 at once, from 1 minute to 60 days long, with 1 to 20 winners. Giveaways need `DATABASE_URL`; the `bot_giveaways` and `bot_giveaway_entries` tables are created on startup (no numbered migration, so a rollback still starts). Entry counts on the post update within 30 seconds.

Giveaways can be scheduled in advance with `starts:`: a delay such as `2d`, or a date such as `12-18 6pm` or `2026-12-18 18:00` in Eastern time (noon when no time is given, up to 60 days ahead). A scheduled giveaway is posted within 30 seconds of its start time and runs for `duration:` from then. `/giveaway list` shows scheduled ones with their start time, and `/giveaway end` cancels one that hasn't been posted yet without drawing anyone. Scheduled giveaways count toward the 25. The `starts_at` and `posted` columns are added on startup; older rows count as posted.

For a Christmas giveaway week (one giveaway a day from December 18 to 24), schedule all seven in one sitting, for example `/giveaway start prize:"Day 1: 50,000 Solari" duration:24h starts:12-18 6pm channel:#giveaways`, then the same with `12-19 6pm` and so on up to `12-24 6pm`. Each is posted and drawn on its own day, and the winners are announced in the giveaway channel.

### Giveaway entry rules and rerolls

Staff can limit who may enter with three `/giveaway start` options: `require_linked:True` (only members who linked their game character with the player link panel), `min_level:` (1 to 500, the server leveling level from chat and voice) and `required_role:` (any role except @everyone). The post shows them on a **Who can enter** line. The rules are checked when a member presses **Enter**, using their current roles, leveling profile and Console link, and a member who doesn't qualify gets a private reply listing every rule they miss. If the leveling profile or the Console link can't be read at that moment (5 second limit, or that feature is off), the member is asked to try again rather than let in. Leaving a giveaway is always allowed, and members who entered before a role was taken away keep their entry. Giveaways without rules work as before.

`/giveaway reroll id: winner:@member` replaces only that winner with a new one and every other winner keeps their win; without `winner:` it draws one more winner as before. A reroll never draws someone who already won that giveaway or a winner an earlier reroll replaced. Every reroll, including one that found nobody left to draw, is written to the `bot_giveaway_rerolls` table with the staff member, the replaced winner and the new winner. The `require_linked`, `min_level` and `required_role_id` columns and that table are created on startup (no numbered migration); to roll back, the older bot ignores them, or drop them with `ALTER TABLE bot_giveaways DROP COLUMN require_linked, DROP COLUMN min_level, DROP COLUMN required_role_id; DROP TABLE bot_giveaway_rerolls;`.

## Community polls

Staff (Manage Server, or any configured staff role) run polls with `/poll create question: answers: duration: [role:] [channel:]` (#104). `answers:` takes 2 to 10 different answers separated by `;` (or new lines), each up to 80 characters; `duration:` is `30m`, `2h`, `1d`, `1 week` and so on, up to 30 days; `role:` limits voting to members with that role. The bot posts the question with one button per answer. Each member has one vote: pressing an answer votes, pressing another moves the vote, and the private reply says which answer counts. The post shows every answer's votes and share as they come in (refreshed at most every 30 seconds), who can vote, who asked and when it closes.

When the time is up (or staff run `/poll end id:`), the buttons are disabled, the winning answer is marked, and the bot replies under the post with the result: the winner with its votes and share, a tie, or that nobody voted. `/poll results id:` shows staff a poll's votes privately at any time, and `/poll list` the running polls (up to 25 at once). Votes are stored in PostgreSQL (`bot_polls`, `bot_poll_votes`, created on start), so polls survive restarts and close on time with several shards.

With `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1, the dashboard's Community events page shows the polls too: the bot sends a snapshot (question, answers with vote counts, the role's name, times and the post's link, never who voted) when a poll starts, when votes change and when it closes (`POST /api/v1/bot/polls`). A snapshot that fails is sent again on the next check; an older dashboard without the route is skipped until the bot restarts, and polls still run in Discord.

## Leaderboard command

`/leaderboard solaris` shows the wealthiest Dune players. A player's total is their banked Solari Credit (`GET /api/players/{playerId}/currency`, the row labelled "Solari Credit"), plus the Solaris coins they carry (`GET /api/players/{playerId}/solaris-coin`), plus the Solaris coins stored at the bases they own (`GET /api/players/{playerId}/bases?access=owner`, then `GET /api/bases/{baseId}/inventory`; co-owned bases count only for their owner); each row shows the total and the split. A player whose bases cannot be read is counted as unavailable rather than shown short. The bot pages the Dune Console player directory (`GET /api/players`, up to 2,000 players; each row's id is `actor_id`) and reads both balances per player with bounded concurrency, since the Console has no bulk balance endpoint. A directory whose rows carry no usable id is reported as an error instead of an empty ranking.

`/leaderboard friends` ranks only the players you follow with `/friends`, by the same Solari total, and only you see the answer.

`/leaderboard rival player:<name>` compares your linked character with another player on Solaris, playtime and PvP kills: both ranks and who is ahead. Only you see the answer.

`/leaderboard playtime` ranks every character in the player directory by total time played (`total_playtime_seconds`, the same value `/profile` shows), cached for five minutes.

`/leaderboard pvp` ranks players by PvP kills from the Console's recorded combat history (`GET /api/players/combat?leaderboardLimit=all`, the same source as the PvP line on `/profile`), then by fewest deaths, and shows each player's deaths and K/D ratio. Deaths count only deaths to other players; storms, sandworms and self-inflicted deaths are left out, and players with no PvP kill or death are not listed. It is cached for one minute. A Console that does not record combat yet gets a short notice instead of an empty board.

`/leaderboard ice` ranks players by Processed Ice (the game 1.6.0 item currency): what they carry (`GET /api/players/{playerId}/processed-ice`, the same number `/profile` shows) plus what is stored in the bases they own (`GET /api/players/{playerId}/bases?access=owner`, then `GET /api/bases/{baseId}/inventory`; co-owned bases count only for their owner). Each row shows the total and the carried / in bases split. A Console that cannot read Processed Ice gets a short notice instead of an empty board.

`/leaderboard builders` ranks the top base builders by building pieces (`piece_count`) across the bases each player owns, from the same `bases?access=owner` reply, then by placed objects (`placeable_count`: machines, storage, furniture); each row also shows how many bases they own. Only players who own a base are listed, and a base counts for its owner only. Both boards come from one shared crawl of the player directory, cached for five minutes.

`/leaderboard dungeons` shows the fastest run for every dungeon and difficulty from `GET /api/dungeons/leaderboard` (the same source as the dashboard's dungeon leaderboard): dungeon, difficulty, best time, party and how many runs were counted, cached for five minutes. Only character names are shown.

With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, `/leaderboard solaris`, `dungeons`, `pvp` and `playtime` (and their live posts) also show the dashboard's weekly race above the all-time board: the top three this week (most Solaris earned, most dungeon runs cleared, most PvP kills, or most time played), the prize for each place, and last week's winners with their prize and whether it was paid. The dashboard runs the races and pays the prizes (`SOLARIS_WEEKLY_PRIZES`, `DUNGEON_WEEKLY_PRIZES` in the game once the winner logs out; `PVP_WEEKLY_PRIZES`, `PLAYTIME_WEEKLY_PRIZES` into the winner's player bank, collected on the dashboard's PvP or Playtime page, so their status reads "in their bank" or "not collected yet"); the bot reads `GET /api/v1/bot/weekly-leaderboards`, cached for a minute. Without the dashboard the weekly section is simply left out.

`/leaderboard pvp` and the live PvP post also show the dashboard's guild wars scoreboard under the weekly race: the top five guilds this week by the PvP kills their members got (each member's kills and deaths count for the guild they are in at the time), with deaths, K/D and top fighter, the three biggest rivalries between guilds, and last week's top guilds. The dashboard keeps the scoreboard; the bot only shows it.

Solari balances are kept as decimal strings and sorted without precision loss. Both boards are shown ten per page with First, Previous, Next, and Last buttons. The optional one-based `page` argument sets the initial page. The ranking is cached process-locally for five minutes (simultaneous requests share one crawl), players whose balance cannot be read are counted as unavailable rather than ranked, and controls are bound to the requesting member and expire after 15 minutes. The output is public, and live Console behavior should be confirmed on a real server.

`/leaderboard solaris`, `playtime`, `pvp`, `ice` and `builders` take an optional `player:` name. The board opens on the page holding that character, with a line saying where they rank; part of a name works, and accents and capitals don't matter. `/leaderboard halloffame` shows the characters with the most weekly race wins and the last four weeks' winners, from the dashboard's hall of fame (needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).

Every board lists everyone ranked, ten to a page, with First, Previous, Next and Last buttons. The member who ran the command pages their reply in place; anyone else who presses a button, or anyone after the reply's 15-minute controls have lapsed, gets their own private copy at the page they asked for.

### Weekly race results post

Set `WEEKLY_RECAP_CHANNEL_ID` and, each time the dashboard closes a week of the Solaris, dungeon runs, PvP or playtime race (or the guild wars scoreboard), the bot posts that week's podium and prizes in the channel once, with the Translate button. It checks every 15 minutes and uses the channel's recent history as the record, so a restart never posts a week twice; a week without a winner isn't posted. `WEEKLY_RECAP_ROLE_ID` optionally pings a role with each post. It needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`, and only shard 0 posts.

With dashboard 2.0.43 or later and its player bank switched on, the same channel also gets one **Weekly bank and bounties** post per week: how many deposits and withdrawals the bank had and about how many Solari they moved, the biggest single deposit and withdrawal, and how many bounties were claimed and paid. Amounts are rounded (such as 1.5M) and nobody is named. A week where nothing moved isn't posted, and nothing is posted while the bank is off.

### Monthly leaderboard recap

Set `MONTHLY_RECAP_CHANNEL_ID` (or pick **Monthly recap channel** on the dashboard's Discord bot page) and, on the first of each month (New York time), the bot posts last month's recap there once, with the Translate button:

- **Solaris, PvP and playtime:** the top three at the end of the month and the three biggest climbers, meaning those who gained the most Solari, kills or hours during the month, with how many places they moved up.
- **Dungeons:** how many dungeon runs were completed and the records set or beaten during the month.
- Links to the full Solaris, PvP, playtime and dungeon boards on the dashboard when `DASHBOARD_URL` is an `https` address, else a pointer to `/leaderboard`.

The game only reports all-time totals, so the bot keeps one snapshot of the boards per month in PostgreSQL (`bot_monthly_leaderboards`, created on start) and compares last month's snapshot with this month's. It checks every 15 minutes on shard 0 and takes the month's snapshot on its first check. If a board can't be read, it waits up to six hours into the month and then takes the snapshot without that board, which is then left out of the recaps that use it. The first recap comes a month after the setting is turned on, and a recap that starts mid-month says so in its "Counted from" line. A character whose Solari couldn't be read at the start of the month isn't listed as a climber, and a character new that month counts from zero for playtime and PvP. Each recap is posted once, even across restarts. It needs `DATABASE_URL`; the dashboard is only used for the links.

### Live leaderboard posts

Each board can have a post that the bot keeps up to date by editing it in place, in a channel of its own:

| Setting | Post |
|---|---|
| `LEADERBOARD_SOLARIS_CHANNEL_ID` | Solari leaderboard: this week's race with prizes and last week's winners, then the all-time top 10 with the banked, carried and base-stored split |
| `LEADERBOARD_DUNGEONS_CHANNEL_ID` | Dungeon records: this week's runs race, then the first ten records |
| `LEADERBOARD_PLAYTIME_CHANNEL_ID` | Playtime leaderboard: the ten characters with the most time played |
| `LEADERBOARD_PVP_CHANNEL_ID` | PvP leaderboard: the ten players with the most PvP kills, with deaths and K/D ratio |
| `LEADERBOARD_ICE_CHANNEL_ID` | Processed Ice leaderboard: the ten players with the most Processed Ice, carried plus stored in the bases they own |
| `LEADERBOARD_BUILDERS_CHANNEL_ID` | Top base builders: the ten players with the most building pieces across the bases they own, with base and placed-object counts |

Every post shows the first page and, when a board has more than ten entries, Previous, Next and Last buttons. Those open a private copy of the full board for the member who pressed them, at the page they asked for, with its own page buttons, so everyone ranked can be seen without one member's paging moving the shared post. A board whose channel is empty is off, and two boards may share a channel. They use the same data as `/leaderboard`. The bot checks every `LEADERBOARD_REFRESH_MINUTES` (1 to 60, default 2) and edits a post only when what it shows changed; the post's "Updated" time is the last change. The all-time Solari and playtime boards are re-read from the Console at most every five minutes (their shared caches), and the weekly races follow the dashboard feed, which re-reads online players every 30 seconds. Moving a board to another channel leaves its old post behind for you to delete. Posts carry the Translate button, never mention anyone, and need `DATABASE_URL` like every persistent panel, plus View Channel, Read Message History, Send Messages, Attach Files and Embed Links in each channel. A board that cannot be read keeps its last post and retries on the next check. Only shard 0 publishes, the owner panel refresh re-publishes them, and a wrong setting turns only this feature off, with a warning in the console.

## Live player list

Set `PLAYER_LIST_CHANNEL_ID` and the bot keeps one post there that shows how many players are online and offline and the server's slots (`SERVER_MAX_PLAYERS`, default 60), then who is online now and who is offline. Online players are listed by character name in alphabetical order. Under Offline, the 10 characters who logged out most recently are listed first with a live "last seen" time, then everyone else alphabetically. The last-seen time comes from the Console's player directory when it reports one (`last_logout_time`); otherwise the bot uses the time it saw the character leave, which it keeps in memory only, so after a restart those characters are listed by name until they log in and out again. `PLAYER_LIST_HIDDEN_PLAYERS` (comma-separated character names or ids, any case) leaves characters such as a bot or test account out of the post and both counts; the bot's own Discord name is always left out. Set `PLAYER_COUNT_CHANNEL_ID` to a channel (a locked voice channel works well) and the bot renames it to the online count, such as "🟢 Players online: 12/60", in the server's primary language; `PLAYER_COUNT_CHANNEL_NAME` replaces that name with your own, using `{online}` and `{max}`. Either can be used alone.

Both come from the same read of the Dune Console's player directory every `PLAYER_LIST_REFRESH_MINUTES` (1 to 60, default 2): `GET /api/players?status=online` for who is online and `status=offline` for every other character the server knows, so the Console decides who counts as online. A character that appears in both reads (it logged in between them) counts as online, and a row in the online read whose own status says `Offline` counts as offline, the same rule the dashboard uses, so the bot and the dashboard name the same people. The offline list is read up to 2,000 characters; past that its count shows a "+". When a list is longer than the post has room for, the rest are counted under it as "more not shown".

The post is edited only when someone moves between the lists, and its "Last change" time is the last time that happened. Discord allows a bot two renames per channel every 10 minutes, so the count channel is renamed only when the count changed and at most once every 5 minutes; a change inside that gap waits for the next check, which writes the newest count. A rename never waits behind another one, so the checks cannot pile up. The bot needs Manage Channels on the count channel, and View Channel, Read Message History, Send Messages, Attach Files and Embed Links in the list channel; the post needs `DATABASE_URL` like every persistent panel, carries the Translate button and never mentions anyone. If the Console can't be read, the post and the channel name keep their last state and the bot retries on the next check (one warning per outage); if only the offline list fails, the count channel still updates and the post waits. Only shard 0 publishes, the owner panel refresh re-publishes the post, and a wrong setting turns only this feature off, with a warning in the console.

## Stat counter channels

Set `STAT_COUNTERS` to a comma-separated list of counters and the bot makes a category of locked voice channels at the top of the server whose names show live numbers, one channel per counter in the order listed. Members can see them but not join them. The counters are:

| Counter | Example name | Comes from |
|---|---|---|
| `time` | 🕘 9:00 AM EST | The clock in `STAT_COUNTERS_TIME_ZONE` (default America/New_York), in 10-minute steps |
| `status` | 🟢 Server online | The Console's `GET /api/server/status` summary: READY is online, starting or updating is starting, anything else offline. Two failed reads in a row show "Server status unknown" |
| `players` | 🎮 Players online: 12/60 | The Console's online player list, counted like the live player list, out of `SERVER_MAX_PLAYERS` |
| `members` | 👥 Members: 1,234 | The server's members, without bots |
| `goal` | 📈 ▰▰▰▰▰▰▰▰▱▱ 266 members until 1.5K | Members without bots toward `STAT_COUNTERS_MEMBER_GOAL`, or the next round number once that goal is reached or when it is empty. The bar has 10 segments, rounds down and is full only at the goal |
| `online` | 🟢 8 · 🌙 1 · ⛔ 1 · ⚫ 30 | Members online, idle, do not disturb and offline, without bots (needs `DISCORD_PRESENCE_INTENT`); without it, 💬 Members online: 87 from Discord's online count |
| `messages` | ✉️ Messages (7 days): 806 | The bot's message archive: members' messages in the last 7 days, without bots, webhooks (relayed game chat) or deleted messages |
| `boosts` | 💎 Boosts: 7 | The server's boost count |
| `storm` | 🌪️ Storm in 2d 5h | Time until the next Coriolis storm forms, from the same timing as `/storm` (the game console's cycle, else `STORM_FALLBACK_SCHEDULE`). Once the storm forms it counts down to the Deep Desert wipe (🔴 Deep Desert wipe in 3h 20m), and shows 🟢 Deep Desert reset for six hours after the wipe. Whole hours past a day, 10-minute steps under one |

Names follow the server's primary language. The bot creates the category (named `STAT_COUNTERS_CATEGORY_NAME`, default "📊 Server stats") or uses `STAT_COUNTERS_CATEGORY_ID`, then one voice channel per counter, each denying Connect to @everyone. It remembers the channels in the database (`DATABASE_URL` is required, so a restart reuses them and never makes duplicates) and only makes a channel again when Discord says it was deleted. Removing a counter from the list leaves its channel for you to delete; adding it back reuses it. The counters are read every `STAT_COUNTERS_REFRESH_MINUTES` (1 to 60, default 5). Discord allows a bot two renames per channel every 10 minutes, so each channel is renamed only when its name changed and at most once every 5 minutes, and a rename never waits behind another one. A source that can't be read leaves its channels on their last names (one warning per outage). The bot needs Manage Channels in the server. Only shard 0 updates them, and a wrong setting turns only this feature off, with a warning in the console.

The `players` counter shows the same number as `PLAYER_COUNT_CHANNEL_ID`, so use one or the other. The `messages` counter needs `DATABASE_URL` and counts from when the message archive started, and the `status` and `players` counters need the game console; a counter whose source isn't set up is left out with a warning. The bot leaves bots out of `members`, `goal` and `online` by reading the server's member list with its Server Members intent: the whole list is downloaded once after a start, then kept current by join and leave events. The online, idle, do not disturb and offline breakdown needs Discord's privileged presence intent: first switch on **Presence Intent** under **Bot → Privileged Gateway Intents** in the Discord Developer Portal, then set `DISCORD_PRESENCE_INTENT=true` (the Pterodactyl egg has the setting) and restart. Setting it while the intent is off in the portal makes Discord refuse the bot's login, which is why it is off by default. Invisible members count as offline.

## CHOAM market command

Users can run `/market` to browse active CHOAM Exchange sell orders grouped by item and grade. Results show each item's lowest asking price, total stock, listing count, and a recommended listing price calculated from the Market Bot's saved buyback percentage. The interactive panel provides an All Categories/category menu and First, Previous, Next, and Last page buttons. Optional `search`, `category`, `seller`, and `page` arguments set the initial view; `seller` defaults to all sellers. Controls are bound to the requesting member and expire after 15 minutes.

The command reads `GET /api/exchange/items` through the configured Dune Console API key and never changes exchange rows. Ensure that key is permitted to read the exchange endpoint. If the game database does not support the exchange schema, the command reports the capability as unavailable.

## Interactive command help

Run `/help` to open the public Arrakis Command Center. It lists every command the bot registers (every subcommand and both right-click Apps commands) exactly once, across 21 categories: General, Your Character, Leaderboards, Market, Bank & Trading, Friends, Groups & Alerts, Voice & Music, Chatbot & Suggestions, Community Tools, Apps (right-click), Moderation, six player administration categories, Backups, Server Operations, Server Monitoring, Updates and Bot Administration. Each command shows who can run it (Everyone, Staff or Owner), its description and a short example, such as `/remind me in:2h what:Check the spice field`; commands without a hand-written example show their required options filled with sample values.

Search finds commands by name and by what they do: run `/help search:<words>`, or press **Search** in the browser and type. Every word must appear in a command's name, description or category; name matches come first. Results show the category each command is in, **Clear search** goes back to the category, and picking a category ends the search. The optional `category` argument opens a section straight away. The controls only work for the member who opened the browser, and it expires after 15 minutes.

Descriptions and examples come from `data/commands.json`, the list of registered commands that ships with each release (see [the command reference](commands.md)).

## Offline alerts

The bot can send a DM when a Discord account goes offline, for example so the server owner knows when their own account dropped. Set `PRESENCE_ALERT_USER_IDS` to the accounts to watch (comma-separated user IDs; right-click a member with Developer Mode on and pick **Copy User ID**). `PRESENCE_ALERT_DM_USER_IDS` lists who gets the DM; leave it empty to send it to the watched account itself.

The account must stay offline for `PRESENCE_ALERT_OFFLINE_MINUTES` (default 2, 0 sends at once) before the DM goes out, so a quick reconnect sends nothing. There is one DM per offline period: the next one comes only after the account was online again. The DM is written in the recipient's language and never pings anyone. When the account comes back (online, idle or do not disturb all count), the recipients get a second DM saying how long it was offline, such as "**name** is back online after 1h 5m offline (since 9:12 PM)". It is only sent after an offline DM went out for that stretch, so a quick drop sends neither; set `PRESENCE_ALERT_BACK_ONLINE=false` to turn it off.

It needs Discord's presence intent: switch on **Presence Intent** in the Developer Portal, then set `DISCORD_PRESENCE_INTENT=true` (see [Stat counter channels](#stat-counter-channels)). Without it the bot logs a warning at startup and sends nothing. The watched account must be a member of the bot's server (`GUILD_ID`). Discord reports invisible members as offline, so switching to invisible also sends the DM. The timer lives in memory: if the bot restarts while an account is offline, no DM is sent for that offline period.

## Link previews

When a member posts a link to a thread in this server, the bot replies with a card describing it: the thread's name, channel, who started it, its tags, its opening post (a forum post's own text, or the message the thread was started from) with its first picture, message and member counts, and an **Open thread** button. When staff post a link to a message in this server, the bot reposts that message as a panel: author, channel, time, text (or a bot panel's text), up to four pictures, file names and a **Jump to message** button.

A preview is only posted when the member and the bot can both read the linked thread or message, it is not in a private thread, and everyone who can see the channel the link was posted in can already read it, so a staff-only thread linked in a public channel gets no preview. Links in ticket channels (opened to single members) get no preview. Links wrapped in `<…>`, in code or behind a spoiler are skipped, at most two links per message are answered, the same link in the same channel is answered once a minute, and replies never ping. `LINK_PREVIEW_THREADS` (default `everyone`) and `LINK_PREVIEW_MESSAGES` (default `staff`) set who may trigger each: `everyone`, `staff` (configured staff roles and the server owner), `owner` (server owner and `OWNER_ROLE_ID`) or `off`.

## Module switches from the dashboard

Administrators pause or resume modules on the dashboard's **Discord bot** page (`/admin/bot`). Every shard asks the
dashboard (`POST /api/v1/bot/control`, `DASHBOARD_URL` + `DASHBOARD_API_TOKEN`) every 15 seconds, sending which modules
are set up and running, and gets back the paused ones. The dashboard never calls the bot, and the bot still opens no
port. The last switches are kept in PostgreSQL (`bot_module_switches`, one row), so a restart while the dashboard is down
runs on them; a failed check changes nothing.

| Module             | What pausing stops                                         |
| ------------------ | ---------------------------------------------------------- |
| `chatbot`          | Answers to pings and automatic replies                     |
| `ticket-assistant` | The ticket helper's answers in tickets                     |
| `leveling`         | XP and level roles for chat messages                       |
| `suggestions`      | Suggestion post summaries and tagging                      |
| `music-requests`   | Songs typed into the music request channel                 |
| `honeypot`         | Softbans in the trap channel (spam bots get through)       |

A module turned off in the environment stays off; resuming it on the dashboard does not start it. Settings, data and
slash commands are not affected.

### Panels, announcements and restart

The same page queues jobs for the bot. Only the first shard asks for them (once the bot is ready), runs each one once and
reports how it went on its next check, which it sends straight away. Nothing is retried, so an announcement is never
posted twice; a job the bot took but never answered shows "No answer" on the page.

An announcement's link buttons (dashboard 2.0.43) arrive as `params.buttons`, a JSON array of `{ label, url }`. The bot
posts only `https://` links with labels of up to 80 characters, five at most, and the labels come out of the text's
3,500 characters; a job whose buttons it cannot read fails instead of posting without them.

Announcements also carry a **Translate · Übersetzen · Traduire** button after the link buttons (in a row of its own when
five links fill the first). A member who presses it gets a private copy of the announcement's title and text in their
Discord language, written by the chatbot's AI model (`CHATBOT_AI`); each translation is kept in memory per text and
language, so the model works once per language, not once per press. Members whose Discord language is English are told
how to change it, and with the model off or busy they get a Google Translate link instead. Staff can untick the button on
the dashboard, which sends `params.translate` = `off`; jobs without that param (older dashboards) get the button. Its
label comes out of the text's 3,500 characters like the link buttons.

| Job                 | What the bot does                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Refresh panel       | Updates (or posts again) one of the panels it keeps, like the control center's refresh menu                      |
| Refresh every panel | The same for every panel, one after another                                                                      |
| Announcement        | Posts a Components V2 card (with any link buttons) in a text or announcement channel; pings only the role picked |
| Restart (owner)     | Reports the job, then restarts every shard like the control center's Restart Bot button                          |

### Channels and roles

The page also changes the bot's `*_CHANNEL_ID`, `*_CATEGORY_ID` and `*_ROLE_ID` settings with pickers. The first shard
sends the server's channels and roles (names and ids, and which roles carry moderation or admin permissions), the panels
it keeps and the settings with their current values to `POST /api/v1/bot/guild` a minute after it starts and every five
minutes. A change is saved in PostgreSQL (`bot_setting_overrides`, one row) on the next check and applied when the bot
next starts: each shard lays the saved values over the environment before it checks it. The environment stays the
default, and **Default** on the page removes a pick. Only keys in `modules/system/botSettingsCatalog.ts` with a Discord id
are ever applied. Staff tier roles, the staff application reviewer and accepted roles, `BOT_CONTROL_CHANNEL_ID`,
`AUDIT_CHANNEL_ID` and the moderation, bot, AutoMod and system log channels stay environment-only, and the dashboard refuses a role setting that points at a role with moderation
or admin permissions. If the database cannot be read at start, the bot runs on the environment values and logs a warning.

## Bot metrics for monitoring

With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, the bot checks in with the dashboard once a minute for its Service status page. From 2.1.1 the check-in also carries how many slash and context menu commands ran and how many command, autocomplete or button errors happened since the bot started (totals only, no command names, members or servers; an expired interaction is not counted as an error).

- **Service status page:** the dashboard's **Discord bot, last 24 hours** card shows commands and errors per hour, the average gateway ping and the peak memory per hour.
- **Prometheus:** the bot never opens a port of its own. Scrape the dashboard's `/api/metrics` with its `METRICS_TOKEN`; it adds `arrakis_bot_up`, `arrakis_bot_gateway_ping_seconds`, `arrakis_bot_resident_memory_bytes`, `arrakis_bot_event_loop_delay_p99_seconds`, `arrakis_bot_commands_total` and `arrakis_bot_command_errors_total` from the last check-in.
- **Reply times (#146):** the check-in also carries how long commands took over the last hour, measured by the bot from when a command starts running (its checks passed) until it finishes, including every dashboard or game server call it waits for. It sends the overall count, median, 95th percentile and how many finished within one second, plus the same for the 15 most used commands by full name (`bank balance`, `Report message`). Command names and numbers only: never members, servers, options or messages. The dashboard's **Discord bot** page shows them in a **Reply times** card against the goal of 95% within one second. Discord's own delivery time is not included.
- **Command usage (#142):** with `DATABASE_URL` set, the bot also counts how often each command is used, per day and by full name (`bank balance`, `Report message`), in the `bot_command_usage` table. Every shard adds its counts once a minute, so a restart loses at most the last minute; the primary shard removes days older than 40 once a day. The five-minute staff numbers feed (`POST /api/v1/bot/stats`) carries the last 30 days: every used command with its count, and the commands nobody used (from `data/commands.json`). The dashboard's **Discord bot** page lists them in a **Command usage** card. Counts only: never who ran a command, where, or with what options. A dashboard older than this ignores the new section.
- **Older dashboard:** a dashboard before 2.1.1 refuses the new fields; the bot logs it once, drops the reply times first and then the totals, and keeps checking in without them until it restarts. Update the dashboard first, then the bot.

## Server status player chart

`/server status` shows how busy the server has been over the last seven days, under the population line. With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, the bot reads the player counts the dashboard samples for its portal (dashboard 2.1.1, `GET /api/v1/bot/population`).

- **Chart:** one bar per hour for the average players online and a mark for that hour's peak, in New York time. Hours the dashboard did not sample stay blank; they are not drawn as an empty server.
- **Peak and average:** the busiest hour of the week (shown in each member's own time) and the average while sampled.
- **Busiest times:** the three busiest hours of the day, as Discord times so every member sees them in their own time zone.

Without the dashboard settings, with a dashboard older than 2.1.1, or before the dashboard has any samples, the card shows as before without this section, and the Console status never waits on it for more than 8 seconds.

## Owner server controls

Members with the configured `OWNER_ROLE_ID` can run `/server start`, `/server stop`, `/server restart`, `/server fix-network`, `/server cleanup-images`, `/server cleanup-build-cache`, `/server services`, and `/server restart-service service:<name>`. Each owner-only subcommand calls the matching Dune Console endpoint and responds ephemerally. `/server services` lists current service status and provides the names accepted by `/server restart-service`. Storage cleanup requests include the Console's exact required confirmation phrase. The Console API key must have permission to execute server operations.

Set `BOT_CONTROL_CHANNEL_ID` to a private staff channel to publish the persistent **Arrakis Control Center**. The Discord server owner and members with `OWNER_ROLE_ID` can use it; authorization is rechecked for every button press, so keep the channel hidden from regular members anyway.

The panel shows live stats: bot version, uptime, gateway ping, shard count, members, process memory, event-loop delay, database state and open upstream circuits, plus the game server's state, population, CPU, memory and disk and the result of the staff health checks. Shard 0 re-reads them every 5 minutes and edits only the panel's buttons and text (the banner is not uploaded again); **Refresh Stats** updates them at once. A Console that does not answer within 8 seconds shows as "did not answer" instead of holding up the panel.

Bot buttons: **System Status** (enabled features), **Diagnostics** (versions, uptime, memory, event loop, database pools, loaded pieces, Discord rate limits, open circuits), **Community Stats** (tickets, staff applications, suggestions, giveaways, leveling, archived messages, voice rooms, reminders and honeypot counts, needs `DATABASE_URL`), **Refresh All Panels**, **Reload Modules**, **Resync Services** (game chat, voice, leveling and music controls), **Duplicate Threads** and **Restart Bot**.

**Duplicate Threads** looks through every public thread the bot made (open and archived, in every channel it can read) for threads with the same name in the same channel, such as a patch notes thread or guide post that was posted twice. In each group the oldest thread stays, or, when a feature saved one as its own (patch notes, guide posts, release announcements, which needs `DATABASE_URL`), every saved one stays. The first press only lists the copies privately and changes nothing. Copies where only the bot wrote and nobody reacted get a **Remove N duplicates** button; pressing it looks again, re-checks each copy just before deleting it, deletes at most 100 per press, and in a text channel also deletes the bot's message the copy hung from. Copies members wrote in or reacted to are only listed, for staff to merge or delete by hand. The bot needs Manage Threads (and Manage Messages in text channels) to delete. About 10 minutes after each start the bot also runs this check by itself and, only when it finds copies, posts one summary in the bot control channel (`BOT_CONTROL_CHANNEL_ID`) with a **Review duplicates** button that opens the same private list; nothing is deleted until staff press **Remove N duplicates**. Without a control channel, or on shards other than 0, the automatic check is skipped. The **Refresh one panel** menu re-renders a single persistent panel. A panel refresh covers every configured guild voice panel plus both the music control and now-playing messages.

Game server buttons (only when the Console is configured): **Server Status** (state, region, population, load, maps that are not ready, newest backup and health issues), **Services**, **Health Check** (the same checks as the staff health alerts with the `HEALTH_ALERT_*` limits, shown at once without their waiting periods; works without `HEALTH_ALERT_CHANNEL_ID`), **Backups** (how many and the newest), **Create Backup**, **Start Server**, **Restart Server** and **Stop Server**. Restart Bot and the three server power buttons ask for a second confirmation, and server writes are never retried. Every answer is private and every operation except Refresh Stats is recorded in the configured activity log. The Console API key needs the same permissions as the matching `/server` and `/backup` commands.

`/server restart` and `/server restart-service` accept an optional `immediate` flag. Normal requests respect the Console Restart Queue and report queued `202` responses; `immediate:true` sends `restartQueue=immediate` to bypass its countdown. Concurrency-conflict `409` responses are shown in the ephemeral error panel.

## Owner update controls

Owners can use `/update game check`, `/update game apply`, `/update runtime fix-steamcmd`, `/update stack check`, `/update stack apply`, `/update game auto-status`, `/update game configure-auto`, and `/update runtime repair`. `/update game check` accepts the optional `fresh` flag. `/update game configure-auto` requires all documented automatic-update fields and forwards its `confirmation` value to the Console. All update responses are ephemeral.

## Backup controls

`/backup list` remains the read-only overview for the backup list and automatic-backup status. Owners can use `/backup create`, `/backup restore`, `/backup download`, `/backup delete`, `/backup delete-all`, `/backup import`, and `/backup configure-auto` for the remaining Console backup operations. Restore and deletion commands require an explicit `confirm:true`; responses are ephemeral.

`/backup restore-system backup:<archive>` restores an encrypted system backup (database, `.env`, `runtime/generated` and `runtime/secrets`) with the Console's preview-then-apply flow. It is Owner only, checked again on every button and form. The command opens a private form for the archive's passphrase and runs a preview, which changes nothing and shows the Console's report. **Apply restore** then asks you to type the archive name before the Console applies it; **Cancel** discards the preview. Only the member who ran the preview can apply it, and only for 14 minutes (the Console forgets a preview after 15). If the archive's Battlegroup identity differs from this server's, or both have an admin audit log, choose with the optional `identity` and `audit-log` options (adopt the backup's or keep this server's). The passphrase is kept in the bot's memory only while the preview is open; it is never logged, stored or shown, and the bot restarting ends every open preview. A failed apply can be retried from the same preview; a 409 from the Console (preview expired or archive changed) needs a fresh preview. After a restore the game services stay stopped: start them with `/server start`. The Console restarts itself to read the restored `.env`; if the restore changed the Console API key, give the bot the new `CONSOLE_API_KEY`. The bot's Console API key needs the `backups:restore-system` permission. Previews, applies, failures and cancels are written to the audit log channel without the passphrase.

External imports require both the backup archive and its metadata as Discord attachments and are limited to 25 MB combined. Downloads are returned as ephemeral Discord attachments and are limited to 10 MB; larger archives must be retrieved directly through the Console.

## Owner player administration

Owners have 38 player administration subcommands covering every item/XP/skill, kick/ban/teleport, cleanup, progression, equipment, inventory-editing, and kick-all route. Examples include `/player items give-item`, `/player items add-xp`, `/player actions kick`, `/player actions ban`, `/player actions teleport`, `/player progression add-currency`, and `/player equipment repair-gear`. Player-scoped operations require the numeric Console `player-id`; disruptive operations also require `confirm:true`.

Options ending in `-json` accept the documented structured value as JSON: `items-json` and `augments-json` require arrays, while `values-json` requires an object. Routes with a fixed Console confirmation phrase supply it automatically; routes whose confirmation phrase is operation-specific expose a required `confirmation` option. All responses are ephemeral.

## Community FAQ panel

Set `FAQ_PANEL_CHANNEL_ID` to publish the persistent Crimson Skies FAQ and banner. It is three posts (panel keys `faq`, `faq-2` and `faq-3`), because it outgrew Discord's one-message limits: the basics (getting started, PvP or PvE, reboots and wipes, linking, game settings), playing together (help, groups and voice, trading, the player bank and bounties, guilds, leaderboards and levels) and community and support (events, suggestions, tickets and player reports, other commands). On startup the bot edits the first post in place and adds or edits the other two below it. The FAQ links the server settings and trade rates channels when `SERVER_SETTINGS_CHANNEL_ID` and `TRADE_RATES_CHANNEL_ID` are set, and its reboot and wipe times follow `REBOOT_SCHEDULE` and `REBOOT_WIPE_DAY`. The chatbot answers from the same sections.

## Community rules post

Set `RULES_CHANNEL_ID` and the bot keeps the community rules there as several posts (the header with its banner, then `-# CRIMSON SKIES RULES PART <n>` parts), each under Discord's message limits. Since 2.0.32 the wording comes from the dashboard's **Admin → Rule book** page (dashboard 2.0.43, `GET /api/v1/bot/rules`, so `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`): the introduction, numbered sections, enforcement steps, the straight-to-a-permanent-ban list and the closing words. The bot keeps the layout, banner, footer and Terms/Privacy links. Until an administrator saves the rule book for the first time, without the dashboard feed, or with an older dashboard, the bot posts its built-in rules (`modules/community/rules/rulesCatalog.ts`); a dashboard that is set up but can't be read leaves the post as it is.

The bot checks the rule book every 5 minutes on shard 0, and a save on the dashboard queues an immediate **rules panel** refresh (within about 15 seconds). Only parts whose text changed are edited, and parts a shorter rule book no longer needs are deleted. When the administrator ticks **Post a change notice**, the bot posts one "Rules updated" message under the rules with their summary and the changed rule numbers, and deletes its previous notice; a notice it first sees more than a week late is not posted. Staff cite rules by number, so add rules at the end of a section.

## Server settings panel

Set `SERVER_SETTINGS_CHANNEL_ID` and the bot keeps one post there with how to connect, the PvP rules, the server's rates and a line about mods. Everything it can read comes from the server: the PvP mode, the server browser name and every live setting that looks like a rate (multipliers, rates, yields and the Rates category, changed ones first, with the game's default beside each) come from the dashboard's `GET /api/v1/bot/server-config` (the same reading as the server information panel, so `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`), the "Other settings" lines are the server information panel's "at a glance" lines, and the daily reboot and Deep Desert wipe come from `REBOOT_SCHEDULE` and `REBOOT_WIPE_DAY`. It links the server information channel (`SERVER_INFO_CHANNEL_ID`) for the player settings and the rules channel (`RULES_CHANNEL_ID`). Three optional settings are the owner's own words: `SERVER_SETTINGS_SERVER_NAME` (the name to search for, instead of the server's display name), `SERVER_SETTINGS_CONNECT_NOTE` (such as a password hint; never put the password itself in a public panel) and `SERVER_SETTINGS_MODS_NOTE` (replaces the default "no mods are needed" line); `\n` starts a new line and each is 600 characters at most. The post refreshes with the server information panel every 5 minutes on shard 0 and is edited only when what it shows changed; a long rates list is shortened to fit one message. Without the dashboard feed it still posts, with the written settings and a note that live rates appear once the feed is connected.

## Trade rates panel

Set `TRADE_RATES_CHANNEL_ID` and the bot keeps one live post there: the CHOAM Exchange right now (active listings, how many come from players, different items for sale and the Market Bot's buyback rate) and the ten most listed items with their lowest ask, stock, listings and buyback price, plus how to price-check anything else with `/market` and `/market-history`. It reads the same Console routes as `/market` (`GET /api/exchange/items` sorted by listing count, `/api/exchange/stats` and `/api/exchange/market`), GETs only, every `TRADE_RATES_REFRESH_MINUTES` (5 to 120, default 15) on shard 0, and edits the post only when what it shows changed; the post's "Updated" time is the last change. A failed item read keeps the last post; missing totals or buyback rate are simply left out. It never mentions anyone and needs `DATABASE_URL` like every persistent panel.

Each item's lowest ask shows how it moved since yesterday, such as **1,250 Solaris** ▲ 250 or ▼ 75, in Solari. Yesterday means the last reading of the previous day in Eastern time; an item that was not in yesterday's list, or whose price did not change, shows no arrow. The bot remembers each item and grade's daily lowest ask in `bot_trade_prices` (created on startup, eight days kept). If that table cannot be read the post still updates, just without arrows.

## Donation panel

Set `DONATION_PANEL_CHANNEL_ID` to publish a persistent "Support the server" post with the community's donation link and a **Donate on Ko-fi** button. The button opens the page in the member's browser; the bot never sees or handles payments. `DONATION_URL` sets the page (it must be `https`; default `https://ko-fi.com/realxkenny`). On startup and on an owner panel refresh, the bot edits its existing post in place or creates it when missing. Leave the channel empty to turn the panel off; delete the old post yourself if you do.

## Ko-fi thank-you posts

From bot 2.0.31 and dashboard 2.0.40 every Ko-fi payment is thanked in Discord. Ko-fi sends its webhook to the dashboard (set Ko-fi's **More > API > Webhooks** URL to `https://<dashboard>/api/v2/support/kofi` and its verification token in the dashboard's `KOFI_VERIFICATION_TOKEN`); the bot reads the dashboard's `GET /api/v1/bot/donations` once a minute on shard 0 and posts one thank-you per payment in `DONATION_ANNOUNCE_CHANNEL_ID` (empty uses `DONATION_PANEL_CHANNEL_ID`, `off` turns it off). Each payment is claimed in PostgreSQL (`bot_dashboard_notices`, id `kofi:<message id>`) before it is posted, so it is never posted twice.

A post names the supporter, the amount and what they did (tip, new or renewed membership with its tier, commission or shop order), quotes their message, and ends with this month's totals and the donation link. When the supporter connected Discord on Ko-fi their account is mentioned without a ping. Private payments are thanked as "An anonymous supporter" without a message; the dashboard never passes on their name, message or Discord account. Ko-fi's **Send test** posts are marked as a test and not counted. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN`, `DATABASE_URL` and dashboard 2.0.40 or later; with an older dashboard the bot logs one error and keeps trying every minute.

## Ko-fi supporter role

Set `KOFI_SUPPORTER_ROLE_ID` (bot 2.0.32) and the bot gives that role to Ko-fi supporters. It reads the same donation feed as the thank-you posts, once a minute on shard 0, and works whether those posts are on or off. A supporter gets the role when they connected Discord on Ko-fi, made the payment public and are in the server; private payments, payments without a Discord account and Ko-fi's **Send test** never give it. Each payment is claimed in PostgreSQL (`bot_dashboard_notices`, id `kofi-role:<message id>`), so it is handled once.

With the role the member gets a DM thanking them, with a **Remove supporter role** button. Pressing it takes the role off and the bot remembers it (`bot_supporter_role_optouts`, created on startup), so later payments never give it back. A member with closed DMs can ask staff, who take the role off by hand; a later public payment would give it again unless the member pressed the button. The bot needs Manage Roles and its own role above the supporter role. The role can also be set on the dashboard's **Discord bot** page under Members. Needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN`, `DATABASE_URL` and dashboard 2.0.40 or later.

## Import Base panel

Set `BASE_IMPORT_PANEL_CHANNEL_ID` to publish a persistent **Import Base** panel. A member presses **Import Base**, uploads one `.json` file (a base download from the Console's Download base, or a base backup, 64 MiB at most) and gets a private answer. The bot only checks that the file is JSON from Discord's CDN and passes it to the dashboard (`POST /api/v1/bot/base-backups`); the dashboard rebuilds it from its learned pieces exactly like its **Base Backups** page and sends it to the member's own linked character. Storage boxes and other containers come back empty and no items are copied. The website and Discord share the limits: five tries a minute and three imports per member per day (New York time); an import the server did not confirm tells the member to check the in-game base backup tool before trying again. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` (the dashboard's `BOT_API_TOKEN`) and dashboard 2.0.39 or later; with an older dashboard members are told it needs a newer one.

## Player bank

`/duel member amount` (3.0.1, dashboard 3.0.1) challenges another member to a coin flip, or to a dice throw with `game:Dice`, for equal stakes from your player banks. The challenge is public and ends after 5 minutes; only the challenged member can accept it, and either of the two can call it off. Nothing moves until it is accepted. Then the dashboard holds both stakes, draws the result and pays the winner, with no house cut; tied dice are thrown again. It needs the bank and Solaris play switched on, the casino's stake cap and daily limits apply, and a member taking a casino break cannot duel.

`/bank` gives members their dashboard player bank in Discord. It needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` (the dashboard's `BOT_API_TOKEN`), and the dashboard must have the bank switched on (`BANK_ENABLED=true`, egg "Player Bank Enabled"); while it is off, members can still see what they stored but cannot take anything out. Every answer is private.

- `/bank balance` shows the member's stored Solaris, up to 15 stored items, their five newest transfers and a link to the dashboard's bank page.
- `/bank history [page]` lists the member's past deposits and withdrawals, ten to a page, from the newest 200 the dashboard keeps. Payments and trades are not part of this list. Needs dashboard 3.0.1.
- `/bank pay member amount [note]` sends Solaris from the member's bank to another linked member's bank. From the large-trade amount set on the dashboard (100,000 Solaris when none is set) the bot asks to confirm first. Both members get a receipt by DM.
- `/bank withdraw solaris amount` and `/bank withdraw item item [quantity]` move Solaris or an item from the bank to the member's linked character. The item option suggests the member's own stored items as they type. Withdrawals work only while the character is logged out, exactly as on the dashboard, and are waiting in the inventory at the next login. Deposits stay on the dashboard, where the member picks the backpack item.

The dashboard does all the work (`POST /api/v1/bot/bank`): the bot names only the member who ran the command, and the dashboard finds their character through the game link, checks it is offline, and moves the Solaris or item with the same rules as its own bank page (one record per transfer, never sent twice; a reply from the game server that cannot be confirmed waits for an administrator on the dashboard's Admin → Transfers page). Each `/bank withdraw` is keyed by its Discord interaction, so the bot never sends a second withdrawal for one command. The bank only answers on the dashboard's own Discord server (`DISCORD_GUILD_ID`) and refuses members whose dashboard access is restricted.

## Player trades (/trade)

`/trade` lets two members swap Solaris and items between their dashboard player banks (#68). These are the same trades as on the dashboard's Bank page, so a trade started in Discord can be answered or accepted on the website and the other way round. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1 with the bank switched on. Every answer is private.

1. The first member runs `/trade offer` with Solaris, an item from their bank (suggested as they type), or both. What they offer is held in their bank straight away, and they get a one-time code. With `partner:@member`, the bot also sends that member the code by DM; otherwise they share it themselves.
2. The other member runs `/trade answer code:<code>` with what they give in return. The bot first shows both sides; nothing leaves their bank until they press **Confirm** (valid for 10 minutes, and only for them). Confirming holds their side and DMs the first member with **Accept** and **Cancel trade** buttons.
3. The first member accepts that exact answer (a changed answer has to be accepted again), and both sides move into the other bank. Either side can cancel while the dashboard allows it, and everything goes back to its bank. Trades expire on their own if nobody finishes them.

`/trade list` shows the ten newest trades with their buttons. Discord offers one item per side; trades with several items are made on the dashboard. The dashboard does all the work (`POST /api/v1/bot/bank-trades`): escrow on both sides, the code, the revision check on every step and the per-member limits are the website's. The bot names only the member who acted, sends each `/trade offer` once (keyed by its Discord interaction) and DMs the other member only when the dashboard says the change is news for them. A closed DM is not an error. Trades only work on the dashboard's own Discord server (`DISCORD_GUILD_ID`) and not for members whose dashboard access is restricted.

## Friend online alerts (/friends)

Members follow other players and get a DM when one of them logs into the game (roadmap #67). `/friends add player:<name>` follows a character (names autocomplete from every character the server knows), `/friends remove` stops following one (it suggests the players you follow), and `/friends list` shows who you follow, which ones are muted and whether your alerts are paused. A member follows at most 20 players. Every answer is private.

The DM names each friend who just came online, with a **Mute** button for up to four of them and **Pause all friend alerts**. A muted friend stays on your list without alerts; `/friends add` with the same player turns them back on. `/friends alerts state:<On|Off>` pauses or resumes all alerts without unfollowing anyone. The dashboard's **Friends** DM switch (in `/notify` and the dashboard's notification settings) is honoured too: with it off, no friend alert DMs are sent. A friend's alert is sent at most once every 30 minutes, so a reconnect does not send a second DM.

A player can choose not to be followed: `/friends hide` hides your linked character (found through the Discord Adapter, like `/moderation ban`), removes every follow of it and refuses new ones; `/friends show` undoes it. Linking is needed for this, because the bot has to know which character is yours.

How it works: shard 0 reads the Console's online list (`GET /api/players?status=online`) every 2 minutes while anyone follows anyone, and compares it with the previous read. Characters are matched with the same key as the live player list (the player id, else the account and name). The first read after a start only remembers who is online, so a restart never alerts for players who were already in game, and a failed read keeps the previous list, so nobody is reported twice after a Console outage. Each alert is claimed in PostgreSQL with one `UPDATE` that also stamps the time, skips muted follows, paused members and hidden players, so two processes or a restart never send the same alert twice. A DM that Discord refuses (closed DMs) is not retried. It needs `DATABASE_URL` (tables `bot_friend_follows`, `bot_friend_hidden` and `bot_friend_settings`, created at start) and a working Dune Console; it has no settings of its own.

## Server busy and quiet alerts (/crowd-alerts)

Members ask for a DM when the game server gets quiet or busy (roadmap #137). `/crowd-alerts quiet players:<number>` sends a DM when the online count drops to that many players or fewer, a good time to log in without a crowd; `/crowd-alerts busy players:<number>` sends one when it reaches that many or more, which often means an event. A member can have both. `/crowd-alerts show` lists them and `/crowd-alerts off which:<Quiet|Busy|Both>` turns them off. Every answer is private.

A member is told only when the count crosses their number between two reads, never while it simply stays above or below it, and gets at most one alert a day (a rolling 24 hours). The DM says how many players are online out of `SERVER_MAX_PLAYERS` and is in the member's language. A DM that Discord refuses (closed DMs) is not retried.

How it works: shard 0 reads the Console's online list (`GET /api/players?status=online`, the same count as the stat channels) every 2 minutes, but only while at least one member has an alert. The first read after a start only remembers the count, so a restart never alerts, and a failed read keeps the previous count, so a Console outage never looks like the server emptying. Each alert is claimed in PostgreSQL with one `UPDATE` that compares the previous and current count with every member's number, skips members alerted in the last 24 hours and stamps the time before any DM is sent, so two processes or a restart never send the same alert twice. It needs `DATABASE_URL` (table `bot_crowd_alerts`, created at start) and a working Dune Console; it has no settings of its own besides `SERVER_MAX_PLAYERS` for the "of N players" text.

## Your guild (/guild)

`/guild` shows a member's in-game guild at a glance (#69): the guild's name, faction and size, how many guildmates are online right now (with up to ten names), the guild bank balance, this week's guild wars standing and the next three scheduled guild operations with their sign-ups. The answer is private, because the bank and who is online are for guildmates only. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1.

Everything comes from the dashboard (`POST /api/v1/bot/guild-overview`), so Discord and the dashboard's Guild page always agree. The bot sends only the member who ran the command; the dashboard finds their guild from their linked character and checks the live roster before it shows anything about the guild. A part the dashboard cannot read right now says so, and the rest still shows. Members without a guild get a link to the guilds that are recruiting, and members who are not linked are pointed at the player link panel. The reply is in the member's language.

## Where am I (/whereami)

`/whereami` shows where your own character is on the map (#113): the nearest named place (a Hagga Basin or Polar Sink region, or "near" the closest one when you are between regions; the Deep Desert sector and whether it is PvP or PvE; Arrakeen or Harko Village), the map, the coordinates and a link to the dashboard's live map. The answer is always private. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1.

It only works for your own character, and only while you are online or for 15 minutes after you log out; later it says when your character went offline and shows no position. Everything comes from the dashboard (`GET /api/v1/bot/whereami`): the bot sends only the member who ran the command, and the dashboard finds the character from the game link, checks the link again after reading the game server, and answers only for the community's own server over an encrypted Console connection. The position is the one the game saves about once a minute, so it can be up to a minute behind while you move. Members can ask four times a minute. A place the live map does not show (a dungeon or instance) is said as such. Members who are not linked are pointed at the player link panel. The reply is in the member's language.

## Market price alerts (/market-watch)

`/market-watch` adds, lists and removes market price alerts from Discord (#74). They use the same watchlist as the dashboard's Market planner, so an alert set in Discord shows on the planner and one set on the planner shows in `/market-watch list`. Every answer is private. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1.

- `/market-watch add item:<item> [below] [above] [grade] [cooldown]` watches an item. Item names autocomplete from the CHOAM Exchange as you type (with grade and lowest price); pick one, because the dashboard only accepts an exact item and never guesses. Set `below`, `above` or both (whole Solaris); `cooldown` is the shortest time between two alerts for the item (15 minutes, 1 hour, 4 hours or 1 day; 1 hour by default). Adding an item you already watch changes its prices instead of adding it twice. The planner holds up to 20 watches.
- `/market-watch list` shows your watches, their alert prices and whether price DMs are on, with a link to the planner.
- `/market-watch remove watch:<watch>` stops watching one; your watches autocomplete as you type.

The bot stores nothing itself: it sends only the member who ran the command to `POST /api/v1/bot/market-watch`, and the dashboard edits that member's own planner with its usual revision check, so a change made on the website at the same moment is never overwritten. Prices are checked by the dashboard about every 10 minutes and alerts arrive as DMs through the reminders feed, following the planner's rules (one DM per crossing, the cooldown, and the opt-out on the planner or in `/notify`). The reply is in the member's language.

## Daily streak (/daily)

`/daily` shows a member's daily login streak and collects its Solaris rewards into their dashboard player bank (#72). It is the dashboard's own login streak, not a separate Discord count: a streak day runs from the 4:00 AM Eastern reboot to the next one, and a day counts when the member's linked character is seen in the game, so Discord and the dashboard's **Daily streak** tab always show the same number. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1. The answer is private.

The reply shows the current and best streak, whether today already counts (and when the streak day ends, or the time left to keep or start a streak), and what the next streak day pays. When the member is linked, the bank is open and earned days are waiting, `/daily` collects them straight away and says how much went into the bank. Each character and streak day pays once, whichever side collects it: the dashboard keeps the claim markers (`POST /api/v1/bot/streaks`), so running `/daily` twice, or collecting on the website as well, never pays twice. If the bank cannot hold the whole amount, the rest waits until the member withdraws some Solaris. While the bank is closed, the reply shows what is waiting instead. Members who are not linked are pointed at the player link panel. The reward ladder is set on the dashboard (`LOGIN_STREAK_REWARDS`).

## Season pass (/season)

`/season` shows a member's season pass from the dashboard (#134): the season's name and number, their level out of the level cap, their points toward the next level, the next reward, when the season ends, and every reward they have unlocked, each marked claimed, ready to claim on the dashboard, being delivered, being checked by staff, or no longer available. An **Open the season pass** button opens the full track on the dashboard, where rewards are claimed. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1, and the answer is private and in the member's language.

The dashboard owns the season, the points and every claim (`POST /api/v1/bot/season`); `/season` only reads them and never claims anything, and the dashboard's Portal shows the same summary in its **Season pass** card. Points are what the member's last visit to the season pass stored: the pass checks the newest progress when it is opened, so a member who has not opened it for a while can see fewer points in Discord, and the reply says so. Up to the 15 newest unlocked rewards are listed, with a count of the earlier ones. Before a season starts the reply shows when it begins; with no season at all it says so.

## Processed Ice buyback

With `ICE_BUYBACK_PRICE` and `GAME_DATABASE_URL` set, players sell Processed Ice on the in-game CHOAM exchange and the bot buys it. Once a minute, on shard 0, it buys every player listing that asks the price or less per unit, cheapest first (100 listings a sweep), and pays the asking price. The seller collects the Solari at the exchange ("Take Solari"), as with the RedBlink Console's market bot. Listings above the price stay up.

The Console's market bot never buys Processed Ice, so this is the bot's own purchase and the two can't collide. It works like the Console's: in one transaction it adds the seller's payment and removes the listing and its item. It writes to the game database and takes no backup first, so keep the server's scheduled backups on.

- `ICE_BUYBACK_PRICE`: most Solari per unit. Empty, `0` or `off` turns the buyback off.
- `GAME_DATABASE_URL`: the game server's PostgreSQL database, reachable from the bot. This is not `DATABASE_URL`.

No tables or columns are added. The database user needs these rights on the existing exchange tables:

```sql
GRANT USAGE ON SCHEMA dune TO ice_buyback;
GRANT SELECT, INSERT, UPDATE, DELETE ON dune.dune_exchange_orders, dune.dune_exchange_sell_orders TO ice_buyback;
GRANT INSERT ON dune.dune_exchange_fulfilled_orders TO ice_buyback;
GRANT SELECT, DELETE ON dune.items TO ice_buyback;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA dune TO ice_buyback;
```

To use the dashboard's `arrakis_readonly` login, give the same grants to it instead of `ice_buyback`. Its default of read-only transactions can stay: the buyback asks for a writable one itself. That login can then change the exchange tables and delete items, so it is no longer read-only for anyone who has its password.

To test without changing anything, set the two settings in `.env`, then run `npm run build` and `npm run ice:dry-run`. It does every step and rolls it back. List a small stack first, or the write rights are not exercised.

Before choosing a price, check what Glacial Ice costs from vendors: it refines 1:1 into Processed Ice, so a price above that cost is free money. Purchases are written to the bot's log.

## Bounty board

`/bounty` gives members the dashboard's bounty board in Discord (dashboard 2.0.36 or later). It needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` (the dashboard's `BOT_API_TOKEN`), and posting or collecting needs the dashboard's player bank switched on (`BANK_ENABLED=true`). Every answer is private.

- `/bounty board` shows the open bounties (highest first, up to 10), which ones have a recorded kill and who made it, and the member's own bounties.
- `/bounty post target amount` puts Solaris from the member's player bank on a player's character (at least 1,000). The target option suggests characters with recorded PvP history as the member types. The Solaris stay reserved in the poster's bank until the target is killed in PvP or the bounty runs out after 7 days and comes back.
- `/bounty cancel bounty` takes down one of the member's own open bounties and returns the Solaris. Once a kill is recorded only dashboard administrators can remove it.
- `/bounty collect` collects every bounty the member's linked character earned with a recorded PvP kill into their player bank, and says why any was refused.
- `/bounty mine` lists the member's own bounties: the running ones, then how the finished ones ended (collected, ran out, taken down by them or by staff), up to 15. Needs dashboard 3.0.1.

The dashboard does all the work (`POST /api/v1/bot/bounties`): it reads kills from the game's recorded PvP history every minute and applies Kenny's strict rules: nobody collects their own bounty, nobody in the target's guild collects one on them, and each hunter collects one kill of the same player per day. A refused claim puts the bounty back on the board. A recorded kill that is not collected within 24 hours goes back on the board too. Each `/bounty post` is keyed by its Discord interaction, so one command never posts two bounties. The poster gets a DM, in their language, when their bounty is collected, runs out or is taken down (`bounty` items in the reminders feed).

### Bounty claimed posts

With `MARKET_REPORT_CHANNEL_ID` set (dashboard 3.0.1), the bot posts a daily market report in that channel from 8:00 AM New York time (#124): up to five items whose lowest asking price rose the most and five that fell the most over the last 24 hours, among the most listed items. A day with nothing to report has no post.

With `GUILD_WARS_REPORT_CHANNEL_ID` set (dashboard 3.0.2), the bot posts last week's guild war result in that channel on Monday from 9:00 AM New York time (#119): the top three guilds with their kills and deaths, and up to three rivalries. A week without a winner has no post.

With `BOUNTY_CLAIMS_CHANNEL_ID` set, the bot posts every collected bounty in that channel (#73): who collected it, on whom and the reward, such as "**Paul** collected the **25,000 Solaris** bounty on **Feyd**.", with a link to the dashboard's bounty board. It uses character names only, as the public board does, and never names the poster or pings anyone. Empty or `off` turns the posts off; the channel can also be set on the dashboard's Discord bot page. The bot reads `GET /api/v1/bot/bounty-claims` (dashboard 2.1.1) once a minute on shard 0 and posts each bounty once, recorded in `bot_dashboard_notices` (so it needs `DATABASE_URL`). When the posts are first turned on, bounties collected in the previous 24 hours are posted too.

## Release announcements

Set `DASHBOARD_URL` to the HTTPS origin of the dashboard, `DATABASE_URL` for announcement receipts, and `ANNOUNCEMENT_CHANNEL_ID` to the changelog channel.

A **forum channel** (recommended) gets one post per release, titled like `Bot v2.0.1 release notes`. The first message is a short card with the version, date, summary and links; the full notes follow inside the post, split across as many messages as needed, in order. Each post is tagged with its product (`Bot`, `Dashboard`) and release type (`Major`, `Minor`, `Patch`). On startup the bot creates any of these tags that are missing, matching existing tags by name so it never duplicates them, and stays within Discord's 20-tag limit. A **text or announcement channel** gets the short card in the channel and the full notes in a thread on it.

Permissions in that channel: View Channel, Send Messages (Create Posts in a forum), Send Messages in Threads, Read Message History, Attach Files and Embed Links; in a text channel also Create Public Threads; in a forum also **Manage Channels** to create the tags. Without Manage Channels posts are still made, just untagged.

On every start the bot checks each release it has posted: it moves notes out of older cards that held them (and may have been cut short) into the release's thread or post, sends any missing parts, edits parts that changed and removes surplus parts it posted itself. Posts that are already correct are left alone, and it never posts a second announcement for a release. The bot reads the dashboard’s public versioned changelog API at startup and every `VERSION_ANNOUNCEMENT_INTERVAL_MINUTES` minutes. The dashboard serves reviewed snapshots, which must be updated after each release; a successful API response does not guarantee that its snapshots are current. See [changelog synchronization](changelog-synchronization.md). Existing `GITHUB_TOKEN` settings are no longer used. Re-import the Pterodactyl egg and configure `DASHBOARD_URL` before enabling announcements.

The HTTP client validates and bounds responses, uses a timeout and a five-minute cache, and retains a last-known-good result for up to 24 hours. Announcements and replay pause if the API fails or returns stale or incomplete data; replay forces a new check before resetting receipts. There is no GitHub fallback. PostgreSQL records each announcement by channel, project repository and version. The bot imports its own legacy messages once, keeps receipts for deleted posts, and serializes each channel with a database lock. Changelog posts do not ping roles or members. Discord sends and receipt writes are not atomic: a crash or failed write immediately after a successful send can leave an unrecorded post. Preserve the release tables when restoring the database.

## Dashboard reminders

When `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` (the dashboard's `BOT_API_TOKEN`) and `DATABASE_URL` are set, the bot sends the Discord reminders a guild leader turns on in the dashboard (**Guild → Operations → Discord reminders**): reminders before a guild operation (by DM to everyone signed up, or in a chosen channel mentioning them), notices when an operation's time or meeting point changes or it is cancelled, guild poll openings and closings (channel only), DM reminders for members registered for a community event, and a DM to each member whose community event attendance reward was paid into their bank.

The bot reads the dashboard's `GET /api/v1/bot/reminders` feed once a minute from the first shard. The dashboard decides what is due and who gets it; the bot records each item in `bot_dashboard_notices` before sending it, so it goes out once even after a restart, and keeps those records for three days. Reminders more than 15 minutes late are no longer in the feed, so a bot that was offline does not send stale ones. Channel posts go only to channels in servers the bot serves and mention only the listed members; closed DMs are skipped. A feed outage is logged once and then every 30 minutes.

On December 24, from noon Eastern until the last door opens at midnight, the feed also carries one `advent-last-door` DM for each member who opened at least one advent door that year (dashboard 2.0.43). The bot writes it in the member's language with the opening time in their own clock and a link to the calendar; members turn it off under the calendar on the dashboard.

Members can also choose one **daily digest** instead of a DM per alert, on the dashboard's notification settings (Discord DMs card, dashboard 2.1.1, #114). The dashboard then holds their optional DMs and, at the hour they picked in their own time zone, puts one `inbox-digest` item in the feed. The bot writes it in the member's language: a heading, how many alerts came in, one line per held DM (the headline its own DM would have opened with, and when it came in), a count of any that did not fit or could not be read, and a link to the inbox. Critical upkeep alerts are never held. Bots before 2.1.1 skip the `inbox-digest` kind, so update the bot together with the dashboard. `/notify` does not change the digest choice.

Members who set **quiet hours** on the dashboard (dashboard 2.1.1, #131) get their optional DMs the same way when quiet hours end: one `inbox-digest` item with `digest.source: "quiet"`, which the bot writes under the heading **Alerts from your quiet hours** in the member's language. DM kinds the member marked urgent, and critical upkeep alerts, are still sent at once.

## Choose your DMs (/notify)

`/notify` shows a member a private panel with one switch per kind of bot DM: **Base upkeep**, **Market and bounties**, **Reminders**, **Storms**, **Events and guild operations**, **Friends** and **Weekly summaries**. A green switch means that kind is on; pressing it turns it off, and the panel is redrawn from what the dashboard saved. **Open on the dashboard** links to the same switches in the dashboard's notification settings (**Inbox → Discord DMs**), so the setting is shared: a change in either place shows in the other. Every DM from the dashboard reminders feed carries a **Notification settings** button that opens the panel, in DMs too.

The dashboard owns the setting (`POST /api/v1/bot/dm-settings`, dashboard 2.1.1). It leaves members who turned a kind off out of the reminders feed, so every bot version respects the switches, and it holds optional DMs back rather than sending them while it cannot read the settings. The switches only mute: turning a kind on never starts alerts a member has not set up (upkeep DMs still need `/base alerts on`, market DMs a price alert on the watchlist). Storms, friends and weekly summaries are kept for DMs that are not sent by the feed yet. Staff messages such as moderation notices, ticket updates and personal `/remind` reminders are not covered.

Each press reads the current settings first and sends the whole new list, so a change made on the dashboard in the meantime is kept and pressing the same switch twice ends in the same state. When the dashboard cannot be reached, the panel shows the reason and no switches. Needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`; an older dashboard without the route answers as unavailable.

## Notice when DMs are closed

Reminders, base upkeep alerts, other dashboard notices and the transcript sent when a ticket is closed all arrive as DMs. When a member has closed their DMs, Discord refuses the DM and the member never learns something was waiting. Set `DM_FALLBACK_CHANNEL_ID` (also on the dashboard's Bot page as **Closed DM notice channel**) and the bot instead posts a quiet mention in that channel: "@member I couldn't DM you a reminder because your direct messages are closed", with how to open DMs from the server's Privacy Settings.

- **Quiet.** The post is sent as `@silent`: the mention shows, but no push notification is sent. It mentions only that member.
- **Private by design.** It names only the kind of DM (a reminder, a base upkeep alert, your closed ticket's transcript or a notification), never what the DM said, because reminders can be private and the channel is not.
- **One per hour.** A member gets at most one notice per hour, however many DMs fail. The hour is claimed in PostgreSQL (`bot_dm_fallbacks`, created on start), so restarts and shards cannot post twice. If the channel cannot take the post, the hour still counts and the bot logs a warning, so a broken channel is not retried for every DM.
- **Members can turn it off.** **Stop these notices** under a notice works only for the member it mentions. `/notify` shows a **Channel notices** switch to turn them off or back on; it is the bot's own setting, so it works even when the dashboard's DM settings cannot be read.
- **Only closed DMs.** Only Discord's "cannot send messages to this user" error (50007, DMs closed or the bot blocked) starts a notice. Other failures, such as a Discord outage, do not.
- The member must still be in the channel's server, and the channel must be one the bot can post in, in a server it serves. Pick a channel every member can see.

Needs `DATABASE_URL`. Empty `DM_FALLBACK_CHANNEL_ID` turns notices off.

## Daily game tip

Set `DAILY_TIP_CHANNEL_ID` (also on the dashboard's Bot page as **Daily game tip channel**) and the bot posts one game tip a day there, such as "**Storms give about two minutes of warning.** Get indoors, or into a Stilltent." with a link to the full guide.

- **Where tips come from.** Tips are taken from the bot's own written game guides in `data/forum-guides`, the **game-tips** and **resources** topics. A tip is a list item that opens with a bold lead and reads as a full sentence (70 to 450 characters). Labels and step-by-step items are skipped. That gives about 80 tips today. Edited or new guides are picked up the next day without a restart, and editing a tip's text makes it a new tip.
- **No repeats within 60 days.** Each post is recorded in PostgreSQL (`bot_daily_tips`, created on start). Tips posted in the last 60 days are skipped and one of the rest is picked at random. If the guides ever hold fewer than 60 tips, the tip posted longest ago is used, so the post never stops.
- **When.** `DAILY_TIP_TIME` is a 24-hour local time (default `12:00`) in `DAILY_TIP_TIME_ZONE` (default `America/New_York`). A bot that was offline at that time posts when it comes back the same day. Each server and local day is claimed in the database before posting, so restarts and a second process never post twice. A failed post is retried after 15 minutes.
- **The link.** When the guide forums are set up and the guide has been posted, the tip links its forum post. Otherwise it names the guide.
- **Language.** The heading and footer follow the server's language. The tip itself is written in English, like the guides.

Needs `DATABASE_URL`. Runs on the primary shard. Empty `DAILY_TIP_CHANNEL_ID` turns it off.

## Community event attendance

Community events on the dashboard (2.0.36 or later) can pay each attendee a Solaris reward into their player bank. Staff confirm who attended; signing up alone is never paid.

- **Roll call from voice.** While everyone is in the event voice channel, a staff member (any configured staff role) runs `/server event-attendance`. It uses the voice channel they are in, or the one picked with `channel`, and the event that started most recently (within the last day, or starting within 30 minutes), or the one named with `event` (its id from the dashboard link). The bot sends who is in the channel (people only, at most 200) to the dashboard's `POST /api/v1/bot/events/attendance`, which re-checks the staff member's dashboard tier (moderator or higher) with Discord and marks every signed-up member in the channel present. The private answer has counts only: marked now, already marked, not signed up, attended and paid so far, the reward per attendee and a link to the event's attendance list. Running it again later in the event only adds newcomers.
- **Check-in (2.1.1).** Set `EVENT_CHECK_IN_CHANNEL_ID` and, when an event starts, the bot posts a **Check in** button there (with the event's page when the dashboard has a public URL). Members who signed up press it within 30 minutes to be marked present; the dashboard's attendance list shows them as **Checked in**, and they are paid with the other attendees. A member who did not sign up is told so and not counted. The answer is private and in the member's language. After 30 minutes the button is disabled. See [Event check-in](#event-check-in).
- **Paying is on the dashboard.** An administrator reviews the list on **Admin → Events** and presses **Pay attendees**. Nothing is paid from Discord.
- **Reward DMs.** Each paid attendee gets a DM through the dashboard reminders feed (`event-payout` items, below) in their language, saying how many Solaris reached their bank.

### Event check-in

`EVENT_CHECK_IN_CHANNEL_ID` (empty or `off` turns it off) needs `DATABASE_URL`, `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.1.1.

- Every minute the primary shard asks the dashboard which events have check-in open (`GET /api/v1/bot/events/check-ins`: published, not cancelled, started less than 30 minutes ago) and posts one **Check in** post per event in the channel. Nobody is pinged. The post is in the server's language.
- Each event is claimed in PostgreSQL before posting (`bot_event_check_ins`, created on start), so a restart or a second process never posts it twice. A bot that was offline at the start time posts when it comes back, if check-in is still open. If Discord refuses the post (for example, missing permissions), the claim is given back and the next minute tries again.
- A press sends the presser's own Discord user id to `POST /api/v1/bot/events/check-in`. The dashboard decides: only members who signed up (seat or waiting list) are marked, only while check-in is open. The bot never marks anyone itself.
- When the 30 minutes are over, the post is edited to say check-in has ended and the button is disabled. Closed rows are deleted after a week.
- Check-in never pays. An administrator pays attendees on **Admin → Events** as before.

### Event results posts

When staff publish a finished event's results on the dashboard (dashboard #204, **Admin → Events → Results**), the bot posts them in Discord (#135). On by default once `DATABASE_URL`, `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` are set (dashboard 2.1.1). `EVENT_RESULTS_CHANNEL_ID` empty posts in the channel the dashboard announces events in (its `COMMUNITY_EVENTS_CHANNEL_ID`), a channel ID posts there instead, and `off` turns results posts off. It can also be set on the dashboard's **Discord bot** page.

- Every minute the primary shard reads `GET /api/v1/bot/events/results`: published results of published, finished events that changed in the last 14 days. Names and prizes only; the dashboard never sends Discord accounts, and nobody is pinged.
- The post has the places with medals, each Solaris prize marked paid or not paid yet, other prizes in words, the total paid into player banks, attendance, the number of photos and the staff note as written, in the server's language. A podium picture shows the top three with their Solaris prizes, and a **See the results** button opens the dashboard results page with the photos.
- The post always stays under Discord's 2,000 characters: the note is cut at 600 characters, long names and prize items are shortened, and places after the podium move to the results page if still needed.
- Each event is claimed in PostgreSQL before posting (`bot_event_results_posts`, created on start), so a restart or a second process never posts it twice. If Discord refuses the post, the claim is given back and the next minute tries again.
- When what the post shows changes (staff edit the results, or a prize is paid), the post is edited once, with a new picture. If the post was deleted, it is posted again; any other failed edit is retried the next minute. Unpublished results leave the post as it is.
- Rows are deleted 30 days after their last change.

### Event voice channels

Set `EVENT_VOICE_CHANNELS=on` and each community event gets its own voice channel:

- It opens 10 minutes before the event starts, named after the event, in the category `EVENT_VOICE_CATEGORY_ID` (it takes that category's permissions; empty puts it at the top of the channel list). Its text chat says what it is for. Staff can run the `/server event-attendance` roll call there.
- It follows the event: a renamed event renames the channel.
- Once the event is over (ended, cancelled or deleted, or past its end time), the channel is removed 15 minutes after the last person leaves. Anyone joining restarts the count, and bots in the channel don't count. While the event runs, the channel stays even when empty.
- An event moved to a later start counts as over for its current channel, and a new channel opens 10 minutes before the new start.

The events are the ones in the server's Discord **Events** tab: the dashboard puts its published community events there, and staff can add their own "somewhere else" events. Voice and stage events already have a channel and are skipped. If staff delete an event channel by hand, it is not opened again for that event.

Channels are tracked in PostgreSQL (`bot_event_voice_channels`, created by the bot), and an event is claimed there before its channel is created, so a restart never opens a second channel. The bot checks once a minute and needs Manage Channels (and View Channel in the category). If Discord refuses to create a channel, the bot logs why and tries again 10 minutes later. Use a different category from the join-to-create voice rooms. Without `DATABASE_URL` event voice channels stay off and the bot logs why.

## Persistent panels

The server information panel follows the server's live settings when `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` are set: every 5 minutes the bot reads the dashboard's `GET /api/v1/bot/server-config` (the RedBlink Console's settings, secrets removed), lays the client settings the server reports over the ones written in `playerConfig.ts`, rewrites "Server settings at a glance" and lists other changed server settings. The messages are edited only when what they show changes. The Landsraad block is one ~3,000-character line, so it is attached as `crimson-skies-landsraad.ini` beside the one-click script instead of being printed in the panel. When the client settings change, the **Player settings updated** post lists the change in a `diff` code block grouped by file and section: green `+` lines to add, red `-` lines to remove, and a changed value as its old line then its new one.

Persistent public panels require `DATABASE_URL`. The bot creates `bot_persistent_panels` automatically using its shared PostgreSQL pool. Rules, roles, verification, the three FAQ posts, server settings, trade rates, donation, tickets, staff applications, account links, blueprints, base import, control center, both server-information messages, music controls, now-playing, and storm panels save their message IDs by channel and stable panel key. Each panel imports existing bot-authored history once (up to 10,000 messages), then fetches its saved ID directly after restarts and during refreshes. Only a confirmed deleted message permits recreation; permission, network, history-import, or database errors pause publication. Locks prevent overlapping publishers sharing that database. Voice panels, ticket archives, and application reviews retain their existing database IDs. As with release announcements, sending and saving are separate operations, so an abrupt crash or failed database write immediately after a successful send can leave an unrecorded post. Back up the registry with the rest of PostgreSQL.

## Panel artwork

Every user-facing Discord panel shares one modern visual language: an indigo accent palette and semantic status colors (`src/shared/discord/panelStyle.ts`), sentence-case headings, and gradient-and-geometry artwork from `data/images/`. Regenerate the artwork with `node scripts/generate-panel-artwork.mjs`; the files keep their names, so no code or deployment changes are needed. The shared renderer selects a typed panel-specific background, applies consistent aspect-cover cropping and text-safe shading, then layers dynamic server names, counts, statuses, release versions, member avatars, and accessibility descriptions without baking live data into the source image. Persistent panels retain their unique backgrounds, welcome and goodbye cards use member-specific avatar banners, and short-lived Components V2 responses automatically receive the `panel-temporary.png` scene when they do not already provide art. Lyrics, voice-room information, and no-cover music cards also include dedicated image attachments. High-volume audit-log records intentionally remain compact and text-first.

## Image descriptions

Every image the bot posts carries a text description (alt text) for screen readers (#84). Pictures that show figures describe them in words: the players-online chart on `/server status` gives the week's peak hour, the average while sampled, the latest count and the number of samples; spice alert maps list how many fields of each size were found, each lit sector with its zone and which sector the close-up shows; `/server usage` gives the latest and peak value of every resource series; level and leaderboard cards list levels, ranks and XP; achievement and level-up cards say who reached what. Panel banners describe their title, and pictures repeated from a linked message say whose message they come from. A test (`tests/shared/discord/imageDescriptions.test.ts`) fails when a new image is added without a description.

## Suggestion forum assistant

Set `SUGGESTIONS_FORUM_CHANNEL_ID` (PostgreSQL required) to let the bot manage a suggestions forum without any paid AI service: it tags new posts, replies to the suggester, lists similar posts, summarizes long discussions and adds a staff-only status panel (Planned, Working on it, Back burner, Not doing, Added) to each post. It also follows the GitHub repositories by itself and moves matching suggestions to Planned, In Progress and Implemented as issues, pull requests and releases appear, while staff buttons stay as overrides. `/suggestions feature start` and `/suggestions feature done` do the same by hand. See [the setup guide](suggestions.md).

## Chatbot

The bot has its own homemade chatbot with no outside AI. Ping the bot, reply to one of its answers or use `/chat ask`. It answers from the FAQ panel, the `/help` command list, live levels, the level and Solari leaderboards, the Coriolis storm schedule, game server status and the latest release notes, does quick math and dice, and says so when it doesn't know. It learns questions and answers from public chat, answers questions by itself when it is confident (after giving members a head start), looks unknown topics up online (game wiki, DuckDuckGo instant answers and Wikipedia, with a source link), answers definitions, weather, news headlines, Steam prices and player counts and currency conversions, can run its own optional AI model inside the bot (`CHATBOT_AI`), and has a mood and per-member rapport that change with how it is treated. Learned answers, taught answers (`/chat teach`) and its mood are kept in PostgreSQL. Members can opt out with `/chat optout`, deleted messages are forgotten, and staff manage what it learned with `/chat learned`, `/chat unlearn` and `/chat purge`. See [the chatbot guide](chatbot.md).

## Discord AutoMod rules

Set `AUTOMOD_RULES=on` and the bot writes Discord AutoMod rules in your server at every start (Server Settings → AutoMod shows them, named `Arrakis Control: …`). Discord itself checks every message against them before it is posted, so they work even while the bot is offline. The rules are:

- **Slurs and sexual content**: Discord's own word lists for slurs and sexual content.
- **Suspected spam**: Discord's spam detection.
- **Mention spam**: blocks a message with more than `AUTOMOD_MENTION_LIMIT` (default 6) unique mentions and turns on Discord's mention raid protection.
- **Invites to other servers** (`AUTOMOD_BLOCK_INVITES`, on by default): blocks `discord.gg` and `discord.com/invite` links. Your server's vanity link and the invites the bot can see at startup stay allowed, plus any codes in `AUTOMOD_INVITE_ALLOW`.
- **Known scam links** (`AUTOMOD_SCAM_LINKS`, on by default): blocks links that pretend to be Discord or Steam, such as fake Nitro gifts (`discord-nitro.click`), look-alike login pages (`dlscord-app.com`, `steamcommunlty.ru`) and "free Nitro, claim here" bait with a link. The list matches the patterns scammers use rather than a fixed list of domains, and never matches the real addresses (`discord.com`, `discord.gg`, `discord.gift`, `steamcommunity.com`, `steampowered.com`). Add your own with `AUTOMOD_SCAM_LINK_WORDS` (comma-separated, `*` as a wildcard, such as `*fake-domain*`).
- **Blocked words**: only when `AUTOMOD_BLOCKED_WORDS` lists words (comma-separated, `*` as a wildcard).

### Set up the rules with one command

Staff with **Manage Server** can run `/moderation automod` to create or update all the rules right away, without a restart and whatever `AUTOMOD_RULES` says. Pick a staff channel in `alert-channel` and Discord posts each blocked message there with the member, the message and the rule that blocked it. The bot keeps that channel on the rules: a later start keeps it as long as `AUTOMOD_ALERT_CHANNEL_ID` is empty. `/moderation automod action:Show the rules` lists the bot's rules (any staff member can use it), and `action:Delete the bot's rules` removes them. Every block also goes to the member's history on the dashboard's Members page.

Blocked members see "Blocked by this server's AutoMod. If this was a mistake, open a ticket or ask a staff member." Set `AUTOMOD_ALERT_CHANNEL_ID` to get Discord's alert for each blocked message in a staff channel. The staff roles (or `AUTOMOD_EXEMPT_ROLE_IDS`) are exempt. The bot needs the **Manage Server** permission.

The bot only manages rules it made itself. A rule staff created by hand is never edited or deleted, and because a server can have only one spam, one word-list and one mention spam rule, the bot leaves out its own when you already have one (it logs which). Changing a setting updates the rules at the next start; clearing `AUTOMOD_BLOCKED_WORDS` or turning `AUTOMOD_BLOCK_INVITES` off deletes that rule. `AUTOMOD_RULES=off` leaves the rules as they are, and `AUTOMOD_RULES=remove` deletes every rule the bot made.

About the "Uses AutoMod" badge: Discord gives it to apps that have at least 100 active AutoMod rules across all the servers they are in. One server holds at most about 10 rules (up to 6 word rules and one of each other kind), and this bot stays in its own server only, so the badge is out of reach. The rules are still worth having for the protection they give.

## Warning points

Staff warn a member with `/moderation warn user reason [points]` (1 to 10 points, default 1). Points count for `WARN_WINDOW_DAYS` (default 30). When a warning takes the member's total to a step in `WARN_TIMEOUT_STEPS`, the bot times them out for that step's length. The default is `3:60,5:1440,8:10080`: 3 points in 30 days means a one-hour timeout, 5 a day, 8 a week. A big warning that jumps two steps applies the longer one; a step already reached is not applied again until the points drop below it. The bot never shortens a longer timeout the member already has, and says so when it can't time someone out (a role above the bot's).

The member gets a DM with the reason, their points and any timeout. The staff reply shows the points, the timeout and the next step. Each warning, and each removal, goes to the member's history on the dashboard's Members page (dashboard 2.1.1 or newer; an older dashboard skips warnings and keeps receiving bans, kicks and timeouts).

- `/moderation warnings user` shows the points that count now and the 15 newest warnings, with expired and removed ones marked. Only you see it.
- `/moderation unwarn warning` takes a warning back by its number so its points stop counting. The record stays, and a timeout it caused stays too; lift that in Discord.

Every `/moderation` warn, unwarn, timeout, kick, ban and unban also gets a case number, shown under the reply and counted from 1 in each server. `/moderation case number` shows one case, and `/moderation cases user` lists a member's 15 newest. Only you see either. Actions the bot takes by itself (AutoMod, the automatic timeout from warning points) and actions taken in Discord's own menus get no case number.

Warnings and cases need PostgreSQL (`DATABASE_URL`); the bot creates the `bot_moderation_cases` table itself, and the `bot_member_warnings` one. Staff can only warn members below their own top role, like the other moderation commands. `WARN_TIMEOUT_STEPS=off` keeps the points without timeouts.

## Raid mode

When a raid hits, `/moderation raid action:on` does three things at once and `/moderation raid action:off` puts all of them back:

- **Slowmode** in every text channel and forum that had less, 30 seconds by default (`slowmode`: 5 seconds to 5 minutes). Channels that were already as slow or slower are left alone.
- **Invites paused** (`pause-invites`, default yes) with Discord's own "Pause invites" switch. If invites were already paused, raid mode leaves them paused when it ends.
- **New members held for review** (`hold-joins`, default yes). With `VERIFIED_MEMBER_ROLE_ID` set, held members simply don't get the verified role. Without it they are timed out for up to 7 days. Staff let one member in with `/moderation raid action:admit member:@name`.

`review-channel` posts a raid mode card in a staff channel with who started it, the settings and the newest held members. It is updated at most every 10 seconds while members join, and shows a summary when raid mode ends.

Ending raid mode with `held` set to `Let them in` (the default) gives held members the verified role, or lifts the timeout raid mode gave them. `Kick them` kicks them instead. Staff changes during the raid are kept. A slowmode staff set by hand stays, invites staff reopened stay open, and a timeout staff gave a held member is never lifted. The reply lists anything Discord refused to put back, with the old value, so staff can set it by hand.

Raid mode is saved in PostgreSQL (`bot_raid_mode`, `bot_raid_mode_channels`, `bot_raid_held_members`, created by the bot) before each change is made, so it survives a restart and can always be ended. Staff need Manage Channels to turn it on or off and Moderate Members to let someone in. The bot needs Manage Channels, Manage Server (for invites), Manage Roles and Moderate Members or Kick Members. Replies are private.

## New account review

Brand-new Discord accounts are a common source of spam and raids. Set `NEW_ACCOUNT_MIN_AGE_DAYS` (1 to 365 days) and every member whose Discord account is younger than that when they join is held until staff look at them:

- They get the limited role `NEW_ACCOUNT_HOLD_ROLE_ID` instead of the verified role (`VERIFIED_MEMBER_ROLE_ID`). Give that role access to only the channels you want waiting members to see, such as the rules and a help channel. Without a hold role, held members simply don't get the verified role.
- They get a DM in their language saying their account is waiting for review and that there is nothing they need to do (`NEW_ACCOUNT_DM=false` turns it off). The welcome DM is not sent to them.
- A card goes to the staff channel `NEW_ACCOUNT_REVIEW_CHANNEL_ID` with the member, when their account was made and how old it was when they joined, and two buttons:
  - **Approve** removes the hold role and gives the verified role. A member still on Discord's rules screen gets the verified role once they accept it. Needs Moderate Members.
  - **Kick** removes them from the server; they can join again later and are checked again. Needs Kick Members.

The permissions are checked when the button is pressed, so who can see the channel doesn't matter. The card then shows who approved or kicked the member, and it also says so when a held member leaves before anyone reviews them. If two staff press at the same moment, the second is told the member was already reviewed. When the bot can't change the member's roles or kick them, the member stays held and the button can be pressed again.

Holds are saved in PostgreSQL (`bot_new_account_holds`, created by the bot), so held members stay held across restarts and are skipped when the bot gives the verified role to members missing it on start. Members held by raid mode are not also held here. The review channel and the hold role can be set from the dashboard's Discord bot page. The bot needs Manage Roles (its role above the hold role and the verified role) and Kick Members. Without `DATABASE_URL` new account review stays off and the bot logs why.

## Ban appeals

Set `BAN_APPEAL_CHANNEL_ID` to a staff channel and members banned with `/moderation ban` can ask staff to look at their ban again:

- Just before the ban, the member gets a DM in their language with the reason and an **Appeal** button. It is sent first because Discord usually refuses DMs once the member no longer shares a server with the bot. The staff reply says whether the DM went through.
- **Appeal** opens a short form: why the ban should be lifted (20 to 1,000 characters) and, optionally, what they will do differently.
- The appeal goes to the staff channel as a card with the member, when and why they were banned and by whom, their warning points and three newest warnings, and how many appeals they made before. A thread opens on the card for staff to discuss it.
- **Accept and unban** lifts the ban; **Decline** keeps it. Both need Ban Members, checked when the button is pressed. The card then shows who decided and when, and the member gets a DM with the decision.

One appeal waits at a time. After a declined appeal the member can appeal the same ban again after `BAN_APPEAL_COOLDOWN_DAYS` (default 30, up to 365); with `0` the first decision is final. A new ban starts with a clean slate. If two staff press at once, the second is told the appeal was already decided. If Discord refuses the unban, the appeal stays open so staff can fix the bot's permissions and press again.

Only bans made with `/moderation ban` can be appealed; bans made in Discord's own menu or by AutoMod can't, because the bot doesn't know their reason or who made them. Banned members can't see the server's channels, so appeals are not tickets: staff talk to the member through the decision DM. Appeals are saved in PostgreSQL (`bot_appealable_bans`, `bot_ban_appeals`, created by the bot). The appeal channel can be set from the dashboard's Discord bot page. The bot needs Ban Members, and View Channel, Send Messages and Create Public Threads in the appeal channel (without the last one the card is posted without a thread). Without `DATABASE_URL` appeals stay off and the bot logs why.

## Link status for staff (/userinfo)

When a staff member (any role in `TRIAL_STAFF_ROLE_ID`, `MODERATOR_ROLE_ID`, `SENIOR_MODERATOR_ROLE_ID`,
`ADMINISTRATOR_ROLE_ID`, `HEAD_ADMINISTRATOR_ROLE_ID` or `OWNER_ROLE_ID`) runs `/userinfo`, the card is private to them
and adds a **Link status (staff only)** section:

- **Linked character**: the member's linked Dune character and whether it is online, read live from the Console through
  the Discord adapter, or "Not linked". Members who are not staff get the usual public card without this section, and
  the bot does not read the link for them.
- **Linked since**: when the member's verification code was accepted by the bot. The Console keeps its own link time
  but does not share it, so links made before 2.1.1 or on the dashboard show "Not recorded" until the member links
  through the bot again.
- **Link last checked**: when the Console last confirmed the link. If the Console can't be read within 5 seconds, the
  card says so and shows the last successful check instead.

Only the Discord user id and those two times are stored (`bot_player_link_records`, created on start; needs
`DATABASE_URL`). That table never stores the character name. Unlinking, or a check that finds no link, removes the
record. The link history, described under Switch your linked character, is kept separately.

## Switch your linked character

Members who start a new character move their link to it with **Switch Character** (#65), on the link panel and on
the "Account already linked" card. They type the new character's exact name, the Console sends a verification code to
that character in game, and they enter it with **Verify Code** as for a first link. The old link stays in place until
the code is accepted, so a mistyped name or a code that never arrives changes nothing. Accepting the code moves the
link in one step. Discord roles are never removed (the linked role stays, the nickname follows the new character) and
the player bank stays with the member, because the dashboard keeps it for the Discord account, not the character.

If the Console will not send a code while the account is linked, the card shows its reason and an **Unlink and Send
Code** button. That removes the old link and asks for the new character's code in the same press; the card warns that
the member has no linked character until they enter the code. It only works for a switch the member started in the
last 15 minutes, and does nothing if the unlink is refused.

Staff see the newest five link changes in `/userinfo` under **Link history (staff only)**: when each character was
linked, switched from one character to another, or unlinked. The history is kept in `bot_player_link_history`
(created on start, no numbered migration; needs `DATABASE_URL`), at most 25 entries per member, and stores the
character names, because naming the characters is the point of the history. Only staff can read it, privately. Only
changes made through the bot are recorded; links made on the dashboard or before 2.1.1 have no entry until the member
links, switches or unlinks through the bot. To roll back, an older bot ignores the table, or drop it with
`DROP TABLE bot_player_link_history;`.

## Allowed links per channel

Staff choose which websites may be linked in a channel with `/moderation allowed-links` (needs **Manage Channels**; replies are private):

- **Set a channel's allowed sites:** `channel` plus `sites`, such as `youtube.com, twitch.tv` (up to 25). A site also allows its subdomains (`youtube.com` allows `www.youtube.com` and `m.youtube.com`, but not `notyoutube.com`). An empty `sites` allows Discord links only. Setting a channel again replaces its list.
- **List channels with a rule** and **Remove a channel's rule**.

In a channel with a rule, and in its threads, a message (or an edit) that links to any other site is removed. The member gets a short notice that mentions them, names the blocked site and the allowed ones, and deletes itself after 15 seconds; a member gets at most one notice per channel every 30 seconds, though every bad link is still removed. Each removal goes to the audit channel (`AUDIT_CHANNEL_ID`) with the member, channel, blocked sites and the original text (Markdown and mentions neutralised).

- Only `http://` and `https://` links count; text such as "example.com" is not clickable in Discord and is left alone.
- Discord's own links (`discord.com`, `discordapp.com`, `discordapp.net`: message links and attachments) are always allowed. Invite links are handled by the AutoMod invite rule, not here.
- Staff (the configured staff roles), members with Manage Messages in the channel and the roles in `ALLOWED_LINKS_EXEMPT_ROLE_IDS` are never checked. Bots, webhooks and system messages are skipped.
- The bot needs **Manage Messages** in the channel to remove messages; without it the message stays and a warning is logged.

Rules are stored in PostgreSQL (`bot_link_rules`, created on start) and cached in memory, so checks do not touch the database. Channels without a rule are not checked. Needs `DATABASE_URL`.

## Deleted and edited message log

Staff search the message archive (see [Message archive and edit/delete logs](#message-archive-and-editdelete-logs)) for deleted and edited messages with `/moderation message-log`, instead of scrolling the activity log channel. Only the configured staff roles can run it, and the reply is private.

- `kind`: **Deleted and edited** (default), **Deleted only** or **Edited only**.
- `member` and `channel` narrow the search to one member or one channel or thread.
- `from` and `to` are whole days written as `YYYY-MM-DD` in New York time; `to` is included, so `from:2027-04-01 to:2027-04-02` covers both days. A date that does not exist (such as `2027-02-30`) or a first day after the last day is refused.
- Results are newest first, five per page; the footer says when there is a `page:` after this one.

Each result shows who wrote the message, the channel, when it was deleted or edited (in the reader's own time zone) and how many attachments it had. A deletion shows the text that was removed; an edit shows the text before and after, with a link to the message. Text is shortened to 220 characters, Markdown is shown as typed and mentions never ping. Messages from bots and webhooks (such as the relayed game chat) are not listed, as in the activity log.

The search reads the archive tables `bot_discord_messages` and `bot_discord_message_edits`; it adds no table and never changes them. How long messages are kept is the archive's own `MESSAGE_ARCHIVE_RETENTION_DAYS` (empty or 0 keeps them until removed), and the footer of every search says the current setting. Messages from before the archive was set up, or sent while the bot was offline, cannot be found. Needs `DATABASE_URL`.

## Scheduled slow mode

Staff with Manage Channels can have slow mode turn on in a channel at busy times, such as during events, and off again
at the end time, with `/moderation slowmode-schedule`:

- `action:Add a schedule channel: seconds: start: end: [days] [time-zone]`: `start` and `end` are 24-hour `HH:MM`;
  an end earlier than the start runs past midnight (Friday 22:00 to 02:00 is Friday night). `days` is `daily`
  (default), `weekdays`, `weekends` or day names such as `fri,sat`; the day is the day the window starts. `time-zone`
  is a name such as `Europe/Berlin`, defaulting to `SLOWMODE_SCHEDULE_TIME_ZONE` or America/New_York. Adding a schedule during its
  window turns slow mode on right away.
- `action:List schedules` shows each schedule's number, channel, delay, days, times and zone, and which are running.
- `action:Remove a schedule id:` removes one; if it was running, the channel's earlier slow mode is put back.

Each schedule is per channel; a server can have up to 20. The bot checks them once a minute:

- When a window opens, the channel gets the schedule's delay, unless it is already as slow or slower (then nothing
  changes and nothing is put back later).
- When it closes, the channel gets back the delay it had before, unless staff changed slow mode during the window:
  their setting is kept.
- While raid mode is on, schedules wait: raid mode sets slow mode itself and puts it back when it ends.
- Whether a schedule is running and what to put back are saved (`bot_slowmode_schedules`, created on start; needs
  `DATABASE_URL`), so a restart in the middle of a window still ends it on time. A deleted channel, or one the bot can
  no longer manage, is let go.

## Find a group (/lfg)

Any member can post a looking-for-group message with `/lfg [template] [activity] [spots] [title] [ping] [open-for] [note]` (a `template`, or `activity` and `spots`): a dungeon run, PvP, a Deep Desert trip, a spice harvest or something else, for 2 to 20 people counting the host. The post shows the host, who is in, the free spots and when it closes, with **Join**, **Leave** and **Close** buttons. It closes by itself when the last spot fills (and then pings everyone in the group once) or when its time runs out (30 minutes to a day, default 2 hours). The host or staff can close it early; the host can't leave their own group.

`ping` mentions one role on the first post only. Members can only ping a role that allows mentions in Discord (unless they may mention every role anyway); @everyone and bot roles are refused. A member can host 2 open groups at once and a server can have 40. Posts are kept in PostgreSQL (`bot_lfg_posts`, created by the bot), and expired posts are closed within 30 seconds by the shard that holds the server.

### Group templates

`/lfg template:` offers ready-made groups as you type, so a common run is one pick: **Dungeon run**, **Deep Desert trip**, **PvP squad** and **Spice run** (4 spots each; the Deep Desert trip stays open 4 hours, the others 2). A template fills in the activity, spots, title, note and how long the post stays open. Anything the member fills in as well replaces the template's value, so `/lfg template:Dungeon run spots:3` posts a dungeon run for three. Without a template, `activity` and `spots` are needed as before.

Staff (the configured staff roles) manage a server's templates with `/server lfg-templates` (replies are private):

- **Add or change a template:** `name` plus `activity` and `spots` for a new one, and optionally `title`, `note` and `open-for`. Saving a name that exists changes only the fields given; type `-` as `title` or `note` to clear it. Saving a ready-made template's name changes it for this server.
- **List templates** shows every template with its activity, size and time.
- **Remove a template** deletes one of the server's own. A ready-made template is hidden instead, and comes back when a template with its name is saved again.

Names are matched without regard to case or extra spaces. A server offers at most 25 templates, the ready-made ones it still shows included, because Discord lists at most 25 choices. Templates are kept in PostgreSQL (`bot_lfg_templates`, created by the bot; dropping the table brings back the ready-made templates and removes the server's own). Changes show in `/lfg` at once on the shard that made them, and within a minute elsewhere. Needs `DATABASE_URL`.

## Honeypot moderation

Staff logs can be split over several channels, and lost welcome and goodbye cards can be re-posted: see [Log channels](logging.md).

Optional automatic spam traps are available through `HONEYPOT_CHANNEL_ID`, `HONEYPOT_LOG_CHANNEL_ID`, and `HONEYPOT_ACTION` (default `softban`, a kick that also deletes their last hour of messages). Leave the channel IDs empty to disable. The trap DMs the member, applies the configured action, deletes their recent messages, and logs outcomes with an Unban button for bans. See [the setup guide](honeypot.md) for channel permissions, exemptions, and testing. The trap channel is renamed to a random `🍯・word-word` name every 8 hours (`HONEYPOT_RENAME_HOURS`, 0 turns it off); its topic is never changed.

The bot publishes a warning panel in the trap channel on startup. It explains the channel's purpose and the configured consequence, and updates through the owner's Refresh Panels control.

Its Status button privately shows members caught and moderation totals. Counts persist with `DATABASE_URL`; otherwise they cover the current bot session.

## Dashboard XP boosts and level roles

On the dashboard's **Discord bot** page administrators schedule double XP boosts (15 minutes to 7 days) and give roles at chosen community levels. The bot reads them every minute, keeps them in PostgreSQL, announces each boost's start and end in `LEVEL_ANNOUNCEMENT_CHANNEL_ID`, and gives or removes the roles. A boost does not stack with `/level event`, only with the booster bonus. Level roles add to the tier roles from `.env`; roles the bot cannot edit, or that carry moderation or admin permissions, are skipped.

## Moderation report

`/moderation report` totals cases by kind and by moderator for this year, a chosen year, or with `period` the last 7 or 30 days. Only you see it.

## Welcome panel

Set `WELCOME_PANEL_CHANNEL_ID` and the bot keeps one welcome post in that channel, with a Translate button. It is edited in place, so it stays at the same spot. Leave the setting empty to keep your own welcome message.

## Announcements from the dashboard

Administrators write announcements on the dashboard's **Discord bot** page, and the bot posts them as a panel, with an optional role ping, link buttons and Translate button. Up to 4 pictures, GIFs or videos can be attached (bot and dashboard 3.0.3). The bot fetches them from the dashboard when it posts; if one cannot be fetched, nothing is posted and the job says which file. Discord limits each file to 10 MB on a server without boosts.

## Panels after a restart

On start the bot compares each panel it keeps with what it would show now, and leaves the ones that match alone. A new "Updated" time alone does not count as a change. Refreshing panels from Discord or the dashboard redraws them all.

## Live bounty board

Set `BOUNTY_BOARD_CHANNEL_ID` and the bot keeps one message in that channel listing every active bounty: who to kill, the reward, who posted it and when it ends, with a button to the website. It checks every two minutes and edits the message only when something changed. Posters are named on this board, unlike the website and the "bounty claimed" posts. It needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 3.0.3 or later.

## Twitch announcements

The bot posts a panel in one channel when a Twitch channel is live playing Dune: Awakening: the streamer, title, viewer count, a preview and a Watch button. Set `TWITCH_CHANNELS=all` (or leave it empty) for every stream in the category, at most five new posts per check, or list channel names to follow only those. It checks every three minutes, posts each stream once and mentions nobody. Set `TWITCH_ANNOUNCE_CHANNEL_ID`, `TWITCH_CHANNELS`, `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`; with no channel set it stays off.
