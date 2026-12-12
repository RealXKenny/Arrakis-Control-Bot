# Changelog

All notable changes to Arrakis Control Bot are documented here.

## [2.0.28] - 2026-12-12

### Added

- Player bank in Discord. `/bank balance` shows your stored Solaris, items and recent transfers from the dashboard's player bank, and `/bank withdraw solaris` and `/bank withdraw item` move Solaris or an item to your character while you are logged out, ready at your next login. The dashboard does the transfer with the same rules as its bank page, so nothing is ever sent twice. Needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and a dashboard with the bank switched on (dashboard 2.0.36). Answers are private.
- Bot release notes reach the dashboard on their own. After each published bot release, the new Dashboard Changelog Sync workflow opens a dashboard pull request that copies the notes into the dashboard's `docs/changelog/bot.md` (which the release announcements read), formats them with the dashboard's Prettier, and moves the dashboard's two bot changelog tests to the new version with the new `scripts/update-dashboard-changelog-tests.mjs`. It checks the result with the dashboard's own bot changelog check, never merges, and skips a version that already has a sync pull request. It needs a `DASHBOARD_CHANGELOG_TOKEN` repository secret (a fine-grained token for the dashboard repository with Contents and Pull requests set to read and write); see [guides/changelog-synchronization.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/changelog-synchronization.md).
- Shared game chat examples. `tests/fixtures/chat-map/`, byte-identical to the dashboard's copy, holds exact `chat.map` message bodies, messages the bridge must accept or refuse, and Discord relay lines with what the dashboard reads back from them. The bot's codec and relay line are tested against them; compare the two copies with `ARRAKIS_DASHBOARD_DIR=../Arrakis-Control-Dashboard npm test -- tests/modules/chat/chatMapContract.test.ts`.
- Deep Desert spice alerts. Set `SPICE_ALERT_ROLE_ID` and the bot pings that role when a new Large spice field blooms in the Deep Desert, in `SPICE_ALERT_CHANNEL_ID` or the storm channel. It checks the dashboard's new spice feed (dashboard 2.0.36) every two minutes and sends one ping per check naming each new field's sector, richest sector first, such as "New Large spice field in the Deep Desert: **D5** (1 Large)". `SPICE_ALERT_SIZES` adds Medium or Small fields (default `large`). Each ping has a **Spice alerts** button to opt in or out. Fields already up when the bot starts never ping, and a field that drops out of a reading for less than 30 minutes is not announced again. Needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`; an older dashboard leaves the alerts quiet with one warning in the console. The Pterodactyl egg has the new settings.
- Server reboot alerts. Set `REBOOT_ALERT_ROLE_ID` and the bot pings that role before each daily server reboot (default 30 and 5 minutes before 4:00 AM Eastern, daylight saving followed), in `REBOOT_ALERT_CHANNEL_ID` or the storm channel. The Tuesday reboot's ping says it also wipes the Deep Desert, so members get their vehicles and loot out; the weekly Coriolis wipe keeps its storm alerts. Each ping has a **Reboot alerts** button to opt in or out. `REBOOT_ALERT_MINUTES`, `REBOOT_SCHEDULE` and `REBOOT_WIPE_DAY` change the times. The Pterodactyl egg has the new settings.

- Restore system backups from Discord. Owners can run `/backup restore-system backup:<archive>` to restore an encrypted system backup with the Console's preview-then-apply restore. The bot asks for the archive's passphrase in a private form and shows the Console's preview, which changes nothing. **Apply restore** then asks the owner to type the archive name before anything is replaced. Only the owner who ran the preview can apply it, for 14 minutes, and the bot checks the Owner role again at every step. Optional `identity` and `audit-log` options answer the Console's Battlegroup identity and audit log questions. The passphrase stays in memory only while the preview is open and is never logged. Every preview, apply, failure and cancel goes to the audit log channel. The game services stay stopped after a restore, so start them with `/server start`. The bot's Console API key needs the `backups:restore-system` permission; see [guides/features.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/features.md).

- Server health alerts for staff. Set `HEALTH_ALERT_CHANNEL_ID` (and optionally `HEALTH_ALERT_ROLE_ID` to ping) and the bot checks the Dune Console every minute and posts when the server is not ready, a service is down, the Console stops answering, CPU or memory stay high, the disk is almost full, or no backup has been made for too long (a missed scheduled backup). Defaults: down for 4 minutes, CPU or memory at 90% for 10 minutes, disk at 90%, no backup for 26 hours; each is an env setting. Each problem pings once and gets one "recovered" line when it clears, a restart never pings twice, and checks pause for 20 minutes from the daily 4 AM reboot. The Pterodactyl egg has the new settings; see [guides/features.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/features.md).

- Weekly PvP and playtime races in Discord. With dashboard 2.0.36, `/leaderboard pvp` and `/leaderboard playtime` and their live leaderboard posts show the dashboard's new weekly races above the all-time board: the top three for most PvP kills or most time played this week, the prize for each place, and last week's winners. These prizes go to the winner's player bank on the dashboard, so their status reads "in their bank" or "not collected yet". The weekly results post (`WEEKLY_RECAP_CHANNEL_ID`) also announces both races' winners and reminds them to collect their prize. Older dashboards simply leave the sections out.
- Market price history in Discord. `/market-history item:<name>` shows how an item's lowest asking price on the market moved over the last five days: the price now and how much is in stock, the five-day low, high and change, and a small chart of the lowest price each hour, with a link to plan the item and set price alerts on the dashboard. Add `grade` to look at one grade only, and `public:true` to show the answer to the channel. The prices come from the dashboard, which now records every listed item every 10 minutes, so the history fills in even for items nobody has looked at. Needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.0.36; older dashboards answer that prices are unavailable.

- Player reports in Discord. Members report a player with **Report a Player** in the ticket panel or by right-clicking a member → **Apps** → **Report player**, using a report form (who, what happened, when and where, evidence). Staff get two buttons on the report: **Combat log** privately shows the reported character's recorded PvP kills, deaths and recent kills from the Console, and **Record verdict** records one outcome with an optional staff note. The reporter sees the outcome in the ticket, the full verdict goes to the audit log channel, and with dashboard 2.0.36 to the dashboard's audit log and the reported member's history. Recording a verdict never punishes anyone; sanctions stay with `/moderation`. The new `bot_player_reports` table is created on start-up without a numbered migration, so rolling back to 2.0.27 still works. See [guides/features.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/features.md).

### Changed

- Player icons in relayed game chat are reused. Before, each of the 120 icons belonged to one player for good, so once 120 players had spoken, every new player got a plain default avatar. The bot now remembers when each player last spoke in game chat. Free icons are still handed out first; once all are taken, a new player gets the icon of the player who has been quiet longest, as long as they have not spoken for 30 days. If that player comes back, they get a new icon the same way. Two players still never share an icon, and active players keep theirs. Existing icon owners count as seen at the time of the update, so nobody loses an icon in the first 30 days. The new column is added on start-up without a numbered migration, so rolling back to 2.0.27 still works.
- The shared bot API examples are checked against the dashboard's copy. The Updater Sync workflow now also compares `tests/fixtures/bot-api/` file by file with the dashboard's `tests/fixtures/bot-api/`, alongside the shared updater, every day, on pushes to `main` that change either folder and on pull requests that touch them, and fails when the copies differ. Before, the two copies were only compared when a contract test was run by hand with `ARRAKIS_DASHBOARD_DIR` set. A pull request passes while an open dashboard pull request carries the identical copy. `npm run updater:sync:check` runs the same check locally (add `-- <dashboard-checkout>` to compare with a checkout).

### Fixed

- Discord names with a colon are relayed to game chat in one piece. A Discord message from a member whose display name contains `: ` (for example `Shai: Hulud`) was written as `[Discord] Shai: Hulud: message`, so players and the dashboard's live chat read the name as `Shai` and the rest as part of the message. The colon is now written without the space after it (`[Discord] Shai:Hulud: message`), and line breaks or other control characters in a name become spaces. Names without a colon and the message text are unchanged.

## [2.0.27] - 2026-12-12

### Added

- The shared updater is checked against the dashboard's copy. A new Updater Sync workflow compares `scripts/updater/` file by file with the dashboard's `scripts/deployment/updater/` every day, on pushes to `main` that change it and on pull requests that touch it, and fails when they differ. A pull request passes while an open dashboard pull request carries the identical copy, so a change can be made in both repositories together. Run it locally with `npm run updater:sync:check` (or `npm run updater:sync:check -- <dashboard-worktree>` to compare with a checkout).

### Changed

- Dashboard guide links open the Portal at the dashboard's home address. The *Your profile and character* and *Dashboard tour* guides in the how-to forum now link the Portal at the dashboard's root instead of `/portal`, which dashboard 2.0.33 only redirects to the root. The guide posts are edited in place on the next start. Older dashboards still answer the root address.

## [2.0.26] - 2026-12-11

### Added

- Staff role check against the dashboard. When `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` are set, the bot reads the dashboard's staff tiers once at start and logs a warning for each staff role that gives no dashboard access, naming the dashboard setting to add it to (`OWNER_DISCORD_ROLE_IDS`, `ADMINISTRATOR_DISCORD_ROLE_IDS` or `MODERATOR_DISCORD_ROLE_IDS`). It never blocks start-up or changes roles. Trial staff are not checked. Needs dashboard 2.0.29; an older dashboard skips the check quietly.
- Staff roles guide. `guides/staff-roles.md` shows how the bot's six staff roles map to the dashboard's three tiers, with an example for both `.env` files.

### Changed

- Dune patch notes now post every past update. A minute after each start the bot reads Funcom's whole patch notes history and posts every update the channel does not have yet, oldest first, one thread every five seconds, including the older updates the first start of 2.0.25 marked as seen. A newer thread the bot posted earlier is posted again after the older ones (and the old one deleted) so the channel reads oldest to newest, unless members wrote or reacted in it. Nothing is posted twice and a thread a moderator deleted is not posted again. `PATCH_NOTES_BACKFILL=off` keeps the old behavior (newest only on the first start, then new updates).

- Clearer live player list. The summary now shows players online, players offline and the server's player slots as separate numbers, so "3 of 60 online" next to "47 offline" no longer looks like a wrong total. Under Offline, the 10 characters who logged out most recently come first with a live "last seen" time, then everyone else by name. The time comes from the Console when it reports a logout time, otherwise from when the bot saw the character leave (kept in memory, so it starts empty after a restart). Existing posts redraw once after the update.

- The activity log shows what people do. Discord audit log entries made by this bot (panel updates, storm countdown renames, threads it opens) or by any other bot account are no longer forwarded to the activity log channel; before, only the bot's storm countdown renames were skipped. Edits and deletions of bot and webhook messages are still archived but no longer posted, and bulk-delete logs list only member messages.
- Better egg variables. Switches the bot reads as true or false are now true/false switches in the panel (Pelican shows a toggle), whole-number settings only take whole numbers in the range the bot accepts, and most settings that only said "see .env.example" now carry the explanation written beside them there. Every lower-case value the bot already accepts (such as on, off, yes, no, 1 and 0 where the bot reads them) stays valid, so existing values keep working; a value in capitals such as TRUE now has to be written in lower case.

### Fixed

- Updating the egg no longer fails. The rule for `AUTO_UPDATE_WINDOW_UTC` contained a `|` inside its regular expression, which the panel splits into a broken rule, so the egg import (and saving the server's startup variables) errored. The rule now accepts the same HH:MM-HH:MM windows without a `|`.
- The live player list no longer lists the bot's own character as a player. `PLAYER_LIST_HIDDEN_PLAYERS` (optional, comma-separated character names or ids) hides other characters, such as test accounts, from the list and the counts.
- Player linking no longer says "Your Dune character has been linked." when the Console's reply to a verification code was unclear (for example an empty or non-JSON reply). Only a clear success from the Console now links the character, gives the `LINKED_PLAYER_ROLE_ID` role and writes the audit entry; anything else tells the member the code was not accepted. Character names longer than Discord's 32-character nickname limit no longer cause a failed nickname update, and `LINKED_PLAYER_ROLE_ID` is now checked like the other role settings.

## [2.0.25] - 2026-12-11

### Added

- Live player list. Set `PLAYER_LIST_CHANNEL_ID` and the bot keeps one post there showing how many players are online out of the server's slots, who is online now and who is offline, by character name. It checks the game server every 2 minutes (`PLAYER_LIST_REFRESH_MINUTES`) and edits the post only when someone logs in or out; the post says when that last happened. Online and offline come from the Console's player directory, so "offline" means every other character the server knows. The post has the Translate button and needs `DATABASE_URL`, like the other live posts.
- Online count in a channel name. Set `PLAYER_COUNT_CHANNEL_ID` (a locked voice channel works well) and the bot renames it to the number of players online out of the server's slots, such as "🟢 Players online: 12/60", in the server's language. `SERVER_MAX_PLAYERS` sets the slots (default 60) and `PLAYER_COUNT_CHANNEL_NAME` sets your own name with `{online}` and `{max}`. Discord lets a bot rename a channel only twice every 10 minutes, so the name changes only when the count changed and at most once every 5 minutes. **Give the bot Manage Channels on that channel.**
- Stat counter channels. Set `STAT_COUNTERS` (such as `time,status,players,members,goal,online,messages`) and the bot makes a "📊 Server stats" category at the top of the server with one locked voice channel per counter, whose names show live numbers: the time in UTC (or `STAT_COUNTERS_TIME_ZONE`), whether the game server is online, players online out of the server's slots, Discord members, members until a goal (`STAT_COUNTERS_MEMBER_GOAL`, or the next round number), Discord members online, members' messages in the last 7 days and server boosts. Members can see them but not join them. The names follow the server's language and are checked every 5 minutes (`STAT_COUNTERS_REFRESH_MINUTES`); each channel is renamed only when its number changed and at most once every 5 minutes, within Discord's limit of two renames per 10 minutes. Use `STAT_COUNTERS_CATEGORY_ID` to put them in your own category. Needs `DATABASE_URL`. **Give the bot Manage Channels.**
- Dune patch notes in Discord. Set `DUNE_UPDATES_CHANNEL_ID` and the bot reads Funcom's patch notes from the official Dune: Awakening site and posts each new update's full notes in its own thread named for the update: a forum post in a forum channel (like the guide forums, tagged **Patch notes** or **Test client**), or a message with a thread under it in a text or announcement channel. It checks every 30 minutes (`PATCH_NOTES_CHECK_MINUTES`), posts each update once even across restarts, starts with only the newest notes so the channel isn't flooded, and edits a thread in place when Funcom adds a hotfix to the notes, with a short line naming what was added. Public Test Client notes are included unless `PATCH_NOTES_TEST_CLIENT=off`. Needs `DATABASE_URL`.

### Fixed

- Egg updates on Pterodactyl 2.0. The updater no longer tries Pelican's egg import on a Pterodactyl 2.0 panel, which answered `405` and logged "Panel: the egg update failed" at every start. It now updates the egg through Pterodactyl 2.0's Admin API when `PTERODACTYL_CLIENT_KEY` belongs to a root administrator (or with `PTERODACTYL_ADMIN_USER` and `PTERODACTYL_ADMIN_PASSWORD`), and otherwise says once per release how to import the egg by hand.

## [2.0.24] - 2026-12-08

### Added

- Low upkeep DMs. The dashboard now checks every member's bases on its own about every 30 minutes, and when a base's water or generator runtime drops to the member's alert level (10% water and 24 hours of generator time unless they changed it on the dashboard's Upkeep page), the bot sends them one DM saying which base needs water or fuel and, for generators, when it is expected to run out. One more DM follows if it gets critical (empty water, or about 2 hours of generator time left); nothing repeats until the base has been refilled. Members turn these DMs off on the Upkeep page. The DM is written in the member's language and needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`, like the other dashboard reminders.
- The server info panel follows the server's real settings. With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, the bot reads the server's live settings from the dashboard (the same reading as its Server config page, taken from the RedBlink Console) when it starts and every 5 minutes. Every client setting the server reports (such as the landclaim segments, durability, water use, inventory size or `Vehicle.MaxVehiclesPerPlayer`) replaces the matching line in the panel's `Game.ini` and `Engine.ini` steps and in `crimson-skies-config.ps1`, and settings the server doesn't report (the Landsraad table, the Base Backup Tool map list, the optional fast build) stay as they were. "Server settings at a glance" is now written from those settings and the server's PvP mode instead of by hand, and lists up to 15 other server settings that differ from the game's defaults (sandworms, gathering, crafting and so on), with a line pointing to the dashboard's Server config page for the rest. The panel is only edited when something it shows changes (it says when it was last updated), and a change to the player settings still posts the "Player settings updated" notice. If the dashboard can't be reached, the panel stays as it is; without the dashboard settings it shows the settings written in the bot, as before.
- Bot numbers on the dashboard's staff dashboards. With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, the bot sends the dashboard a few counts every 5 minutes: Discord members (and how many are online), open and unclaimed tickets, tickets opened per day and by category, the median time to close a ticket, suggestions, running giveaways and their entries, honeypot catches, staff applications waiting, pending reminders, members with levels, archived and deleted messages per day, and private voice rooms. Only numbers are sent, never names, IDs, channels or message text. Moderators see the tickets and safety numbers on the Moderator dashboard, administrators the community numbers on the Admin dashboard. A dashboard older than 2.0.24 is left alone after one log line.
- `/base` shows your bases at a glance: each base's water level, when its water is expected to run dry (once the dashboard has seen enough of your water use), and when its generator fuel runs out, with bases that need care first and marked ⚠️. It uses the same readings as the dashboard's Upkeep page, for the character you linked, and answers privately unless you set `public`. Needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`.
- Market price alert DMs. Price alerts on the dashboard's Market planner watchlist now come to you as a Discord DM: the dashboard checks the lowest asking price of every watched item about every 10 minutes, and when it drops to your low alert or rises to your high alert, the bot DMs you the item, the price and your alert. It DMs once per crossing (the price has to come back inside your range before the next one) and keeps the watch's cooldown. Turn them off on the Market planner. The DM is written in the member's language and needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`, like the other dashboard reminders.
- Sign up for community events in Discord. A dashboard community event's post now has **Join**, **Leave** and **My status** buttons, and the bot answers each press privately in the member's Discord language: whether they're going or on the waiting list (and at which position), when it starts, how many are going, and **Google Calendar** and **Apple / Outlook (.ics)** buttons to put it in their calendar. A Join press takes the same seat as signing up on the dashboard, and the post's going count updates within a minute. Event reminder DMs before the start now have an **I can't make it** button that gives the seat to the next member on the waiting list. Needs dashboard 2.0.24 and `DASHBOARD_URL` + `DASHBOARD_API_TOKEN`.
- DMs in each member's language. Reminders, low upkeep and market alert DMs, ticket closing notes, staff application answers, honeypot notices and music DMs are now written in the member's language: the language they picked on the dashboard, otherwise the Discord language they last used with the bot, otherwise the server's language. The bot remembers each member's language in a new `bot_member_locales` table, made automatically on start. `BOT_TRANSLATIONS=false` still keeps everything in English. Public panels stay in English with their Translate button.
- Discord moderation in the dashboard's member histories. The bot now sends the dashboard every ban, unban, kick, timeout, lifted timeout and AutoMod block from Discord's audit log, whoever did it (the bot's commands, Discord's own menus or AutoMod), so staff see them in a member's history on the dashboard's Members page. Only the action, the member, who did it, the reason and the time are sent. It needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`; a dashboard older than 2.0.24 is left alone after one log line. **Give the bot the View Audit Log permission** (it logs a warning on start when it is missing); the bot now also asks Discord for the Guild Moderation gateway intent, which needs no switch in the Developer Portal.

### Fixed

- Pressing **Enter** on a giveaway could also trigger the "This control is no longer available" answer; giveaway buttons are now recognized as current controls.

## [2.0.23] - 2026-12-08

### Added

- Optional fast build. The server info panel has a new "Optional • Fast build" block with the three lines that make building and filling much quicker (`m_DefaultBuildAndFillTimeInSeconds`, `m_BuildAndFillStartThresholdTimerInSeconds`, `m_BuildableBuildAndFillHoldTimes`). The one-click `crimson-skies-config.ps1` script now asks "Do you want fast build? (y/n)" and only adds them if you answer yes.
- Players hear about new settings. Whenever the player settings in the server info panel change, the bot posts a "Player settings updated" notice in the server info channel listing exactly what changed (new, changed and removed lines, such as `Vehicle.MaxVehiclesPerPlayer`: `50` → `100`) and how to update: edit `Game.ini`/`Engine.ini` from the panel or run `crimson-skies-config.ps1` again. Only the newest notice is kept; the old one is deleted when a new one is posted. The first start of 2.0.23 posts one for this release's changes.
- Service status check-in. With `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` set, the bot checks in with the dashboard once a minute, so the dashboard's new Service status page can show whether the bot is connected to Discord (and its ping), whether its database answers, whether the Discord chat bridge is connected to the game's RabbitMQ and whether the music player has a music server. Only health flags and numbers are sent. A failed check-in is logged once until it works again.
- Coriolis storm stages. The storm panel and `/storm` now show the storm the way the game runs it: a 6-hour Communinet warning, about 9 hours of build-up, about an hour at its peak, then the Deep Desert wipe and reset, each with its own time and the current stage marked. The panel also says what the storm wipes (Deep Desert structures, vehicles, containers and loot; spice fields, resource nodes and points of interest move) and what stays safe (character, skills, Hagga Basin bases and anything stored outside the Deep Desert), and says "Deep Desert reset: new layout" for a few hours after the wipe.
- Storm times without the Console. When the Console reports no Coriolis cycle or can't be reached, the storm panel, `/storm`, alerts, countdown channel and AI answers use the weekly reset schedule instead (new `STORM_FALLBACK_SCHEDULE`, default `tue 10:00` UTC for official North America servers, `tue 05:00` for Europe, `off` to turn it off).

### Changed

- The storm is timed from the Deep Desert wipe. The Console's Coriolis time is when the Deep Desert resets; the storm now starts building up about 10 hours before it instead of being shown as a 24-hour window. Storm alerts ping before the build-up and also say when the Deep Desert is wiped, the countdown channel reads "Storm now, wipe in 5h" during the storm, and the AI's storm answers and Coriolis facts (`/dune`) cover the stages, the official reset times and what gets wiped.
- The AI answers game questions itself instead of telling players to check the wiki. Asked "when was Chapter 2 for Dune: Awakening released?" in game chat, it now says 11 September 2025 (with Update 1.2). The game wiki search used to send the whole question ("Chapter 2 Dune Awakening released") and the wiki found nothing; it now retries with the game's name and "released" removed and with the numbered name ("Chapter 2"), and the AI is told never to send people to the wiki or ask them to search.
- Far more to answer from. The bot now carries a snapshot of the whole Dune: Awakening wiki (the opening of every article on awakening.wiki, well over 1,500 pages: locations, items, weapons, vehicles, NPCs, contracts, journeys and updates) that works even when the live wiki is slow or down, reads the game's official Steam news (patch notes, hotfixes, update announcements) for questions about patches and updates, and its built-in game facts now know when the game and every update came out: launch (Head Start 5 June 2025, full launch 10 June 2025), Chapters 1 to 3, Update 1.4 (self-hosted servers), Update 1.5 (console launch and single-player), Update 1.6 Blood and Ice (Polar Sink, 1 December 2026), character transfers and every DLC pack. Snapshot pages only answer when someone asks the bot, never unasked.
- New client settings in the server info panel. `Game.ini` now also has the Base Backup Tool map restriction (including the Polar Sink, `PolarCap_1`) and a DuneGameMode section (half durability loss, half water use, double water use in storms), next to the landclaim, inventory and Landsraad settings.
- The `Engine.ini` step is back: `[ConsoleVariables]` with `Vehicle.MaxVehiclesPerPlayer=100`, so players can own up to 100 vehicles. The one-click script sets it (replacing any older value) instead of removing it, and "Server settings at a glance" lists the vehicle limit, the survival settings and the optional fast build.

## [2.0.22] - 2026-12-07

### Added

- `/profile` shows more of your character from the game server: each specialization track with its level and how many of its keystones you own, your Frostbite stacks next to the other vitals, and a new **Collection** section with how much research you have done, how many customizations you have unlocked and how many of your vehicles are in Vehicle Backup or Stored for Recovery. It needs a RedBlink Console from December 2026 (v1.4.75 or later); anything an older Console doesn't report is left out.

### Fixed

- Translated replies no longer leave the end of a line in English: a line that joins several parts with " · ", such as the activity line on `/profile`, is now translated part by part.

## [2.0.21] - 2026-12-07

### Changed

- Every guide the guide scout posts is now a full written guide, like the bot's own guides: `##` sections, numbered steps, bullets and **bold** names and numbers, instead of a list of the page's headings and a "Read the full guide" link. The AI model (`CHATBOT_AI`) writes each guide a few sections at a time, so long pages are covered completely, and a guide is only posted when every part came out (a page that fails three times is left out). Without the AI model, or with `GUIDE_SCOUT_AI=off`, the scout no longer posts link-only summaries; new guides wait until the AI can write them. CPU use stays as in 2.0.20: one write-up per check, the first check 20 minutes after start.
- 17 new written guides cover every Method guide the scout had found, for 74 game guides in total: best builds for Testing Stations 136 (Fire), 195 (Poison), 24 (Dark), 89 (Radiation), 152 (Electric) and The Old Quarry, a class guide for all five classes, the main story Act 2 (A Sign From Above, Water Fat, The Jackal, Searching for Answers) and The Great Convention Acts 3, 4 and 5 with puzzle answers as spoilers, every Lost Harvest DLC quest, the Arrakeen and Harko Village social hub contracts, where to farm every Landsraad kill task, the Gun Parts, Blade Parts and Sinkcharts delivery tasks, The Old Quarry weapons and armor ranked and the best unique vehicle parts. The character creation, fast travel (now with the world map) and Trials of Aql guides were extended.
- The link-only posts the scout made in 2.0.19 and 2.0.20 are replaced on the next start. A post whose page a written guide now covers becomes that guide in place (same thread, same forum), or is deleted when the guide lives in another forum; posts of event guides that are over (the Scourge event, CHOAM salvage rights) are deleted; any other link-only post is queued and rewritten in place by the AI. Deleting needs Manage Threads in the guide forums; without it the bot logs it and tries again on the next start.

## [2.0.20] - 2026-12-06

### Added

- How-to guides for members. Set `HOW_TO_CHANNEL_ID` to a forum channel and the bot posts 19 guides on using the bot and the dashboard, tagged **How-to** and kept up to date like the game guides: start here (pinned at the top when the bot has Manage Threads), linking your game character with the Link Account button, signing in to the dashboard, your profile, leaderboards and weekly prizes, moving Solaris and the casino, the live map, live chat and the in-game AI, talking to the bot, reminders and storm alerts, giveaways, the advent calendar and seasons, poker, levels, voice rooms and music, tickets, suggestions and the roadmap, languages and Translate, a dashboard tour and a cheat sheet of every member command. Links to dashboard pages use `DASHBOARD_URL`, and channels such as the link-account, tickets and roles channels are mentioned by the channel settings you already have, so the guides point at your own server; anything not set up reads as plain text. The guide scout never posts in this forum.
- Every update keeps the bot's Pterodactyl egg up to date. With `PTERODACTYL_URL` and an application API key (`PTERODACTYL_APPLICATION_KEY`), each new release now also updates the egg itself, not just the server's startup command and Docker image: new settings appear in the Startup tab with their defaults, changed descriptions, defaults and rules are refreshed, settings that are gone are removed, and the install script and images follow the release. The egg's description shows the release it matches, and values you already set are never changed. On Pelican panels the API does it directly (give the key Eggs read and write). Pterodactyl's API cannot edit eggs, so there the update signs in to the panel's admin area as `PTERODACTYL_ADMIN_USER` with `PTERODACTYL_ADMIN_PASSWORD` (plus `PTERODACTYL_ADMIN_TOTP_SECRET`, the authenticator secret, if the account uses two-factor), imports the new egg under Nests, checks the result and signs out. The panel's reCAPTCHA must be off for that. Without the admin sign-in the new egg is saved as `.arrakis/pterodactyl-egg.json` and the console names what differs once per release. Only the bot's own egg is ever changed, a failed sign-in is retried after 6 hours at the earliest, and `PTERODACTYL_EGG_SYNC=false` leaves the egg alone. On Pterodactyl, import the 2.0.20 egg once by hand so the new admin settings exist; from then on it happens by itself after each update (from the next server restart).
- A Processed Ice leaderboard. `/leaderboard ice` ranks players by Processed Ice, counting what they carry and what is stored in the bases they own, and shows the split on each row. Set `LEADERBOARD_ICE_CHANNEL_ID` and the bot also keeps a live Processed Ice post in that channel. Servers on a game version without Processed Ice get a short notice instead of an empty board.
- A top base builders leaderboard. `/leaderboard builders` ranks players by the building pieces in the bases they own, then by placed objects (machines, storage, furniture), and shows how many bases each owns. A base counts for its owner only, never for co-owners. Set `LEADERBOARD_BUILDERS_CHANNEL_ID` for a live post.
- `/factions` shows how many players are Atreides, Harkonnen or neutral as one bar: green Atreides on the left, white neutral in the middle and red Harkonnen on the right, with the count and share of each. The numbers come from the dashboard (needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`), which counts every character by the House it has more faction reputation with; no reputation, or the same with both, counts as neutral. `private:true` shows it only to you.

### Changed

- The game chat channel gets cleaned up. Once per bridge channel, the bot removes its own old-style relay lines (`**[Hagga Basin] Keane:** text`) from before 2.0.19, so the channel only shows the new look with player names and icons. Member messages, the new webhook lines and the bot's other posts are left alone. It needs PostgreSQL to remember that a channel is done, runs in the background after startup and logs how many lines it removed; giving the bot Manage Messages there makes it much faster. `CHAT_BRIDGE_CLEANUP=off` skips it.
- The honeypot works like the popular honeypot bots now. By default it **kicks** whoever posts in the trap channel (a softban: banned and unbanned at once) so Discord also deletes everything they posted in the last hour in every channel, and they can rejoin once their account is safe. `HONEYPOT_ACTION` is now `softban` (default, `kick` also works), `ban`, `timeout` or `log`; `HONEYPOT_DELETE_MINUTES` sets how far back their messages are deleted (default 60, up to 7 days, 0 keeps them). Before acting the bot DMs the member that they were caught and how to secure a hacked account (`HONEYPOT_DM`, on by default; `HONEYPOT_REINVITE_URL` adds a rejoin link to kick DMs). `HONEYPOT_TIMEOUT_FIRST=true` times them out for an hour first, which stays if they rejoin, and `HONEYPOT_FORWARD_MESSAGE=true` forwards what they posted to the log channel. Members who use another bot's slash command in the trap are caught too.
- The honeypot warning is shorter: one line saying what posting does, and a counter button (**Kicks: 12**, **Bans: 3**…) that updates after each catch and still opens the full status. Log entries name the member (without pinging), show when their account was created and when they joined, and list anything that failed. Bans get an **Unban** button for a day, for staff with Ban Members. Staff and the owner who post in the trap are logged instead of ignored, and get the member DM as a preview.
- Every egg setting is now viewable and editable in the server's Startup tab, including the tokens, passwords and keys that only a panel administrator could see before, so you can manage the whole bot configuration from the panel. Anyone with Startup access to the server can read them, so only give that access to people you trust with the bot's credentials.
- Every Discord leaderboard shows everyone. The live leaderboard posts now have Previous, Next and Last buttons when a board runs past ten players; they open your own private copy of the full board at that page, so paging never moves the shared post for everybody else. On a `/leaderboard` reply, anyone can now press the page buttons: the member who ran it pages it in place and everyone else gets a private copy, even after the reply's controls have lapsed.

### Fixed

- Player icons in relayed game chat no longer fail silently. At startup the bot now checks that the dashboard serves the icons (`<DASHBOARD_URL>/api/assets/chat-avatars/001.png`) and logs either "Player icons are on" or exactly why they aren't loading: a 404 (dashboard older than 2.0.19 or the wrong `DASHBOARD_URL`), a redirect, a block by something in front of the dashboard such as Cloudflare, or no connection. It also says when icons are off because `DASHBOARD_URL`, PostgreSQL or webhooks are missing, and warns when PostgreSQL can't save a player's icon.
- The bot no longer sits at its CPU limit. The guide scout from 2.0.19 had the AI model (`CHATBOT_AI`) write up to 3 long guides right after every start and every check, each taking up to 10 minutes of full CPU, and the model used 8 CPU threads even on a server limited to 2 cores (Pterodactyl's "CPU limit 200%"), where the extra threads only wait on each other and keep the CPU pegged. Now the model's threads follow the server's CPU limit (`CHATBOT_AI_THREADS=auto`, the new default: one less than the cores the server may use, at most 8; a higher number is lowered to the limit), the AI writes one guide per check with a shorter job (5-minute cap), the first check waits 20 minutes after the bot starts, and a guide that was written but failed to post is posted next time instead of being written again. `GUIDE_SCOUT_AI=off` keeps the scout but posts summaries with a link instead of AI write-ups.

## [2.0.19] - 2026-12-06

### Added

- Guide forums full of Dune: Awakening guides. Set `GUIDES_CHANNEL_ID`, `GAME_TIPS_CHANNEL_ID`, `BUILDS_CHANNEL_ID`, `CRAFTING_CHANNEL_ID` and `RESOURCES_CHANNEL_ID` to your forum channels and the bot posts 57 full guides, current to game version 1.6.0, one forum post each: the Trials of Aql, the Polar Sink story, Testing Stations, every class trainer quest line, Deep Desert survival and routes, the Landsraad and the Lasgun in guides; survival, worms, storms, factions, taxes, PvP and cold in game-tips; character builds, specializations and base building in builds; augments, the best weapons, armor and tools and every vehicle in crafting; and where to farm water, spice, every ore, the Polar Sink materials and every crafting component in resources. Posts have steps, locations and numbers, are tagged, and are edited in place when a guide is updated. A deleted post is never posted again.
- The bot keeps finding new guides. Every 6 hours (`GUIDE_SCOUT_HOURS`) it checks the web for Dune: Awakening guides it hasn't posted and posts up to 3 (`GUIDE_SCOUT_POSTS_PER_RUN`), tagged **New**, in the forum that fits. With the bot's AI on (`CHATBOT_AI`) each one is a full guide in the bot's own words; without it, a summary of what the guide covers with a link. `GUIDE_SCOUT=off` turns it off. Guide posts credit the sites they are based on in a small line at the end; `GUIDE_SOURCES=off` hides it.
- Translate any message. Right-click (or long-press) a message → **Apps** → **Translate** shows you a private copy of it in your Discord language. The entry is named in your language too (Übersetzen, Traduire, Traducir…). The bot's own posts are translated from its catalog at once; members' messages use the bot's AI model (`CHATBOT_AI`). When the AI is off or busy you get a short note and an **Open in Google Translate** link instead. Nobody gets pinged by a translation.
- Discord AutoMod rules. Set `AUTOMOD_RULES=on` and the bot creates and keeps up to date AutoMod rules in your server: Discord's slur and sexual content lists, spam detection, mention spam with raid protection (`AUTOMOD_MENTION_LIMIT`, default 6), invite links to other servers (`AUTOMOD_BLOCK_INVITES`, your own invites stay allowed, `AUTOMOD_INVITE_ALLOW` adds more) and your own `AUTOMOD_BLOCKED_WORDS`. `AUTOMOD_ALERT_CHANNEL_ID` sends Discord's alerts to a staff channel, and staff roles (or `AUTOMOD_EXEMPT_ROLE_IDS`) are exempt. Rules staff made by hand are never changed; `AUTOMOD_RULES=remove` deletes the bot's rules. Needs Manage Server.
- One-click setup for the server settings. The server info panel has a `crimson-skies-config.ps1` file: close the game, right-click it and choose **Run with PowerShell**. It backs up `Game.ini` and `Engine.ini` (as `.bak` files next to them), puts the server's sections into `Game.ini` (replacing older copies), removes lines earlier versions of the panel asked for, and removes `Vehicle.MaxVehiclesPerPlayer` from `Engine.ini`. It is built from the same settings the panel shows, so the two always match.

### Changed

- In-game chat looks like a real conversation in Discord. Each line now shows under the player's own name and where it was said, such as **Keane · Hagga Basin** or **Keane · Proximity**, with the player's own Dune icon, instead of a bold `[Hagga Basin] Keane:` prefix on every line from the bot. A player's back-to-back lines are grouped like normal Discord messages. The bot does this with one webhook per bridge channel, so give it **Manage Webhooks** there; without it, or with `CHAT_BRIDGE_WEBHOOKS=off`, lines are posted by the bot as `` **Keane** `Hagga Basin` text ``. Every player gets one of 120 original Dune icons (sandworm, crysknife, ornithopter, twin moons, thumper, spice bloom and more, in six colours), picked at random the first time they speak in game chat. The bot remembers it, so it never changes, and no two players share one. The icons are served by the dashboard (`DASHBOARD_URL`) and remembered in PostgreSQL; without either, players get a plain default avatar.
- Chat from the Polar Sink map (`PolarCap_1.0`) is labelled **Polar Cap** instead of its raw map name.
- Crimson Skies now has PvP in the Deep Desert. The FAQ panel says so ("PvE + Deep Desert PvP"), the "Is Crimson Skies PvP or PvE?" answer explains that other players can attack you in the Deep Desert, and the chatbot answers "is this server PvP?" from it.
- The server info panel shows the new player settings: `Game.ini` now holds only the BuildingSettings (9 landclaim segments, 30-minute Base Backup Tool restriction, building restriction limits off), InventorySystemSettings (80 slots, 500 volume) and LandsraadSettings sections. The `Engine.ini` step is gone, and with it the old 50-vehicle line, so the game's default vehicle limit applies. A new "Server settings at a glance" section sums the settings up in plain words, including the Landsraad (7-day cycle, 3 decrees, player voting and territory control on, 2 control points per cycle, top 5 guilds, contracts up to 3 active with a daily bonus of 70 and a task goal of 56,000).

### Fixed

- The storm countdown channel no longer floods the activity log. Each time the bot renamed the `STORM_COUNTDOWN_CHANNEL_ID` channel, a "ChannelUpdate" entry was forwarded from Discord's audit log to the activity log channel. The bot now skips its own renames of that channel; changes anyone else makes to it, and every other channel update, are still logged.

## [2.0.18] - 2026-12-05

### Added

- A PvP leaderboard. `/leaderboard pvp` ranks players by PvP kills, with their deaths and K/D ratio, from the game console's recorded combat history (the same numbers `/profile` shows). Only fights between players count: deaths to storms, sandworms or your own mistakes don't, and players who haven't been in a PvP fight aren't listed. Set `LEADERBOARD_PVP_CHANNEL_ID` and the bot also keeps a live PvP post in that channel, edited in place whenever the standings change, like the other live leaderboards. Translated like the rest of the bot.
- The bot knows Dune: Awakening out of the box. Built-in answers cover the vehicles (Sandbike, Treadwheel, Buggy, Sandcrawler and the Scout, Assault and Carrier Ornithopters), the regions (Hagga Basin, Deep Desert, Polar Sink, Arrakeen, Harko Village), the Coriolis storm, sandworms, spice, water and stillsuits, heat, shields, Solari, factions, the Landsraad and the five disciplines, in Discord and in game chat.
- Web lookups search the Dune: Awakening wiki (awakening.wiki) first, before the Dune lore wiki and Wikipedia, so game questions get the game's answer. `CHATBOT_GAME_WIKI_URL` changes it, or `none` turns it off.
- `/dune` is a quick Dune: Awakening reference. Start typing a topic (vehicles, regions, the Coriolis storm, sandworms, spice, water, shields, factions, classes and more) and the bot answers with the same built-in facts its AI uses. Add `private` to see the answer on your own.
- Giveaways. Staff start one with `/giveaway start`, giving the prize, how long it runs (up to 60 days) and how many winners. Members press **Enter** to join, or press it again to leave. When time is up the bot draws the winners at random, marks the post as ended and pings them. `/giveaway end` finishes one early, `/giveaway reroll` draws one more winner, and `/giveaway list` shows the running ones.
- A storm countdown in your channel list. Set `STORM_COUNTDOWN_CHANNEL_ID` and the bot renames that channel to the time left before the next Coriolis storm, such as "🌪️ Storm in 2d 4h", every 10 minutes, in the server's language. The bot needs Manage Channels there.
- Weekly race results. Set `WEEKLY_RECAP_CHANNEL_ID` and, when a week of the Solaris race or the dungeon runs race closes, the bot posts that week's winners and prizes there once. `WEEKLY_RECAP_ROLE_ID` can ping a role with each post.
- Find yourself on a leaderboard. `/leaderboard solaris`, `playtime` and `pvp` take a `player` name and open on the page holding that character, with a line saying where they rank. Part of a name works.
- `/leaderboard halloffame` shows the characters with the most weekly race wins and the last four weeks' winners, from the dashboard's new Hall of fame.

### Fixed

- The AI no longer makes up answers from other games and films. Asked "what is a scout ornithopter?" in game chat, it had called it a Star Wars speeder bike. The chatbot, the in-game **Arrakis** AI and the ticket helper now treat every question as being about Dune: Awakening unless it is clearly about something else, and when they have nothing to go on they say they don't know instead of guessing.
- Slash commands stopped updating in 2.0.17: Discord refused the whole command list with "Command exceeds maximum size (8000)" because `/player`, with its translated descriptions, had grown past Discord's 8,000-character limit for one command. A few of its repeated option descriptions are shorter now ("Dune player ID.", "Confirm this action.", "Console confirmation phrase."), which brings it back under the limit, and a test now checks every command's size in every language so this can't ship again.

## [2.0.17] - 2026-12-04

### Added

- Live leaderboard posts in Discord, each in its own channel. Set `LEADERBOARD_SOLARIS_CHANNEL_ID`, `LEADERBOARD_DUNGEONS_CHANNEL_ID` and `LEADERBOARD_PLAYTIME_CHANNEL_ID` and the bot posts that board in its channel and keeps it up to date by editing the same post, so members can see who's on top without running a command. The Solari post shows this week's race (prizes and last week's winners) and the all-time top 10 with the banked, carried and base-stored split; the dungeon post shows this week's runs race and the fastest runs; the playtime post shows the ten characters with the most time played. The bot checks every 2 minutes (`LEADERBOARD_REFRESH_MINUTES`, 1 to 60) and only edits a post when the standings changed. A board with no channel set is off. The posts have the Translate button, and a deleted post comes back on the next check.
- `/leaderboard playtime` ranks every character by total time played, ten per page, translated like the rest of the bot.

### Changed

- AI answers no longer show their sources. The chatbot, the in-game **Arrakis** AI and the ticket helper still look things up online for fresh answers, but replies no longer end with a "Sources" or "Source" line or links to the sites they came from. Weather, dictionary, Steam and currency answers drop their source line too, and answers the bot learned from chat no longer link back to the original message. News headlines still link to their articles.
- In-game AI answers no longer put an **@** in front of the player's name, since game chat can't ping anyone. An answer now reads "[Arrakis AI] PlayerName …", in game and in the map's Discord bridge channel.

### Fixed

- Linking your game character no longer hangs when the bot can't reach the game. **Link**, **Verify** and **Unlink** now answer with a short message saying the game server's link service isn't available right now instead of a generic "This interaction failed" error, whether the adapter token is wrong, the adapter is off or the server is down. `ADAPTER_TOKEN` is also cleaned up before it's sent (spaces, stray quotes and a pasted `Bearer ` prefix are removed), and on startup the bot checks the token once and logs one clear warning naming `DUNE_DISCORD_ADAPTER_TOKEN` if the Console rejects it. The new messages are translated like the rest of the bot.

## [2.0.16] - 2026-12-04

### Added

- `/profile` shows more of your character. A new **Combat & activity** section lists your PvP kills, PvP deaths and K/D ratio from the Console's recorded combat history, your dungeon runs and your total time played. **Currency** adds the Processed Ice you carry (game update 1.6.0), and **Vitals** adds heat exhaustion with a **Sunstroke** tag and, once the game saves it, the cold bar and frostbite stage. The new lines are translated like the rest of the bot.
- The weekly Solaris race in `/leaderboard solaris` now says that banked, carried and base-stored Solaris all count, and that players in the game are checked every 30 seconds. The dashboard now re-reads everyone who is online every 30 seconds, so the weekly standings keep up with what players earn between its full updates.

### Fixed

- The update supervisor no longer fills the console with "Up to date" every few minutes. It says "Up to date" once when the bot starts and again only when the version changes; checks that find nothing new stay quiet. Updates found, installs and failed checks are still logged as before.

## [2.0.15] - 2026-12-04

### Added

- Ask the AI from inside the game. Start a map chat message with **Arrakis** and a question, such as "Arrakis when is the next storm?", and the bot's chatbot answers in the same map's chat a moment later, tagged **[Arrakis AI]** and addressed to you. It knows everything the Discord chatbot knows: the FAQ, staff-taught and learned answers, the command list, storms, server status, the Solari leaderboard, web lookups and, when `CHATBOT_AI` is on, the bot's own AI model. The question and the answer show in the map's Discord bridge channel too. It works on the maps in `CHAT_BRIDGE_ROUTES` and is on whenever the chat bridge and the chatbot are; set `GAME_CHAT_AI=off` to stop it. Each player can ask once every 15 seconds (`GAME_CHAT_AI_COOLDOWN_SECONDS`) and each map gets at most 6 answers a minute (`GAME_CHAT_AI_PER_MAP_PER_MINUTE`). `GAME_CHAT_AI_TRIGGER`, `GAME_CHAT_AI_TAG` and `GAME_CHAT_AI_MAX_LENGTH` (400 characters) change the word, the tag and the answer length. With `GAME_CHAT_AI_GUILD_CHAT=on` it also answers in guild chat (guild and party chat are the same in game), in that guild's chat only, and never posts guild chat to Discord; it needs write on `chat.guild.*` and read on `chat.intercept`. Proximity and whisper chat are never answered.
- A **Translate · Übersetzen · Traduire** button on every changelog post. Release posts in the changelog forum, every part of their notes, and `/changelog` now carry the button, and pressing it shows you a private copy of the whole release in your Discord language. The notes come from the dashboard's translated release notes; a release the dashboard hasn't translated yet is translated by the bot's own AI model when `CHATBOT_AI` is on (the first press on a release can take a few minutes on the CPU, later presses are instant), and otherwise shows in English with a line saying so. Existing release posts get the button the next time the bot starts, by editing them in place, so nothing is reposted.
- The bot's README now links our community Discord, [discord.gg/UaFvK5ebGU](https://discord.gg/UaFvK5ebGU).

### Fixed

- The **Translate** button on automatic posts now ends its private copy with a note in your own language. Before, members on Spanish, Japanese and the other newer languages saw that note in French.

## [2.0.14] - 2026-12-03

### Added

- `/advent` shows the dashboard's Christmas advent calendar in Discord: today's door and its free in-game gift, when the next door opens (every day at 12:00 AM Eastern Time from December 1 to 25), the gifts of earlier doors that are still open, and a button to claim them on the dashboard. Gifts arrive in game within a minute or two of logging out. Needs `DASHBOARD_URL`, like `/roadmap`.
- The bot speaks 10 more languages. Besides English, German and French, it now answers in Chinese (Simplified and Traditional), Italian, Japanese, Korean, Polish, Portuguese (Brazil), Russian, Spanish (Spain and Latin America) and Turkish. More of Discord's languages follow in later releases. Each member gets command replies, buttons, menus, forms and autocomplete suggestions in the language set in their Discord settings, and slash command descriptions show in that language in Discord's command picker. The **Translate** button on automatic posts works in every one of them too. Members whose Discord language isn't on the list get the server's language, then English. `BOT_TRANSLATIONS=false` still keeps every reply in English.
- Faster automatic updates. The update supervisor now checks GitHub every 2 minutes (`AUTO_UPDATE_INTERVAL_MINUTES`, which replaces `AUTO_UPDATE_INTERVAL_HOURS`; the old setting still works while the new one is unset). Without `AUTO_UPDATE_GITHUB_TOKEN` it checks every 5 minutes at most, because GitHub allows only 60 anonymous requests an hour per server; with a token an unchanged answer costs nothing. When GitHub's rate limit is reached, it waits until GitHub's reset time instead of asking again. The dashboard's release signal is read every 10 seconds instead of 30.
- The bot can take GitHub's release webhook itself. Give the bot server a second port in the panel, set `AUTO_UPDATE_WEBHOOK_PORT` and `UPDATE_WEBHOOK_SECRET`, and point the bot repository's release webhook at it: the bot updates within seconds of a release, without going through the dashboard. Only signed release deliveries for the bot's own repository start a check, and the release is still verified as always.
- Pterodactyl panel support for updates. With `PTERODACTYL_URL` and an application API key (`PTERODACTYL_APPLICATION_KEY`, Servers read and write), the supervisor keeps the server's startup command and Docker image in line with the egg of each release it installs, leaving every setting as it is. With a client API key (`PTERODACTYL_CLIENT_KEY`) it also restarts the server once so the change takes effect. Variables a newer egg adds are named in the console, because Pterodactyl can't edit eggs over its API. The bot itself never sees these keys.

### Fixed

- The ticket review form accepts "yes" and "no" in the member's own language ("Ja", "Nein", "Oui", "Sí", "はい" and so on). Before, it took only the English words, and a German "Nein" didn't fit in the box.

### Upgrading

- Import the new bot egg for 2-minute update checks (it replaces `AUTO_UPDATE_INTERVAL_HOURS` with `AUTO_UPDATE_INTERVAL_MINUTES`) and set `AUTO_UPDATE_GITHUB_TOKEN`. The new supervisor starts after the next restart following this update.

## [2.0.13] - 2026-12-02

### Added

- The bot speaks German and French. It answers each member in the language set in their Discord settings: command replies, buttons, menus, forms and autocomplete suggestions come in English, German or French. Members on another Discord language get the server's language when it is German or French, and English otherwise. Slash command descriptions show in German and French in Discord's command picker too, while command names stay the same for everyone. Posts the bot makes on its own stay English (see the Translate button below), as do release posts and picture cards. Set `BOT_TRANSLATIONS=false` to keep every reply in English.
- A **Translate** button on the bot's automatic posts. Panels (rules, FAQ, roles, tickets, music, voice and more), storm alerts and welcome messages now have a **Translate · Übersetzen · Traduire** button that shows you a private copy of the post in your Discord language. Existing panels get the button the next time the bot starts.
- `/leaderboard dungeons` and `/leaderboard solaris` show this week's race at the top: the three characters with the most dungeon runs (or the most Solaris earned) this week, the prize for each place, and last week's winners with the Solaris they won and whether it has been paid. Needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`, like Discord reminders.
- An AI **ticket helper** answers members first in their support tickets. It reads the ticket form and replies right away from the FAQ, staff-taught answers, the command list and web lookups, using the chatbot's own AI model when `CHATBOT_AI` is on. Each answer has a **Talk to staff** button and a **Solved, close ticket** button. When it can't help, when the member asks for a person (in English, German or French), after its last answer (`TICKET_ASSISTANT_MAX_REPLIES`, default 4), or as soon as staff reply or claim the ticket, it hands the ticket to staff: it pings the staff roles once, marks the ticket card **Waiting for staff**, and never answers in that ticket again, even after a restart. Player reports go straight to staff (`TICKET_ASSISTANT_SKIP_CATEGORIES`). Off by default: set `TICKET_ASSISTANT=true`. The chatbot no longer answers mentions in ticket channels while the helper is on.

### Changed

- `/leaderboard solaris` counts the Solaris coins stored at the bases a player owns, shown as "in bases" next to banked and carried Solaris. Co-owned bases count only for their owner, so nothing is counted twice.

## [2.0.10] - 2026-12-02

### Added

- `/changelog` shows the release notes of the bot or the dashboard right in Discord. It shows the newest release unless you pick a version, suggests versions as you type, and links to the full notes and the GitHub release. Pick **Dashboard** under `product` for the dashboard's notes.
- `/roadmap` shows what's being built, tested and planned for the bot and the dashboard, newest changes first, with a link to each entry. Pick a `status` to see one stage, including what was released. Both commands read the dashboard and need `DASHBOARD_URL`.

### Fixed

- Reminders understand delays written in words: "remind me in an hour to check the spice", `/remind me in:half an hour` and "a day" or "one week" now work instead of being turned down.

## [2.0.9] - 2026-12-01

### Added

- Discord reminders from the dashboard. When `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` (the dashboard's `BOT_API_TOKEN`) and `DATABASE_URL` are set, the bot sends the reminders guild leaders turn on in the dashboard under **Guild → Operations → Discord reminders**: reminders before a guild operation (by DM to everyone signed up, or in a chosen channel mentioning them), notices when an operation's time or meeting point changes or it is cancelled, guild poll openings and closings, and DMs before community events members registered for. Each one is sent once, even after a restart, and a bot that was offline doesn't send stale reminders when it comes back.
- Releases are checked before they're installed. The installer and the automatic updater now confirm, from GitHub's signed build-provenance record, that a release archive was built by this repository's release workflow on `main` before installing it, on top of the checksum check. Releases from 2.0.9 on carry that signed record. Set `AUTO_UPDATE_ATTESTATION=off` only if your server can't reach the GitHub API.

## [2.0.7] - 2026-11-28

### Added

- Snooze buttons on reminders. A reminder posted in a channel now has **Snooze 10 min** and **Snooze 1 h** buttons, so you can push it back without typing it again. Only the member the reminder is for can use them, and the buttons are removed once it's snoozed.
- `/remind clear` cancels all of your waiting reminders at once.
- Reminders sent by direct message now have the snooze buttons too, and a snoozed one comes back as a direct message.
- Ask the chatbot for a reminder. Ping the bot (or use `/chat ask`) with "remind me in 10m to check the harvester" or "remind me to refuel in 2 hours", and it sets a real reminder, the same as `/remind me`, and tells you its number.
- Storm alerts can warn more than once. Set `STORM_ALERT_MINUTES` to up to three times separated by commas, such as `60,10`, and the role is pinged an hour before the storm and again 10 minutes before. Each warning goes out once, even after a restart; a bot that starts late only sends the latest warning that is due, and each new warning replaces the previous one in the channel. A single number works as before.

### Changed

- `/remind cancel` now lists your waiting reminders as you type, with each one's time and text, so you no longer need `/remind list` first to find its number.

## [2.0.6] - 2026-11-28

### Added

- Storm alerts. Set `STORM_ALERT_ROLE_ID` to a role and the bot pings it once in the storm channel before each Coriolis storm starts, 60 minutes ahead by default (`STORM_ALERT_MINUTES`, 5 to 720). The storm panel and `/storm` get a **Storm alerts** button that gives or removes the role, so members choose whether they're pinged. Each storm is pinged only once, even after a restart, and the previous alert is removed when the next one goes out. The bot needs Manage Roles with its role above the alert role. A wrong value in either setting only turns the alerts off, with a warning in the console; the storm panel keeps working.
- `/remind`: personal reminders. `/remind me in:2h30m what:Refuel the ornithopter` pings you in the same channel when it's time, or sends a direct message with `private:true`. Times can be written as `10m`, `2h30m`, `1d 4h`, `1 week` or a number of minutes, from 1 minute to 365 days. `/remind list` shows your waiting reminders and `/remind cancel` removes one. Reminders are kept in PostgreSQL, so they survive restarts; one that came due while the bot was offline is sent when it's back, marked as late. Each member can have 25 waiting, and a reminder only ever pings the member who set it.

### Fixed

- Music sometimes didn't join its voice channel after the bot started. Discord can still show the bot in the channel from before the restart, and joining on top of that could time out; the bot now leaves that leftover connection first and then joins. A half-finished join no longer blocks every later attempt, and if the server isn't loaded yet when the bot starts, it checks again 30 seconds later instead of waiting for Lavalink to reconnect. The console now says why music couldn't join (once, then every 5 minutes while it keeps failing) and when it gets in, and the bot keeps retrying on its own.

## [2.0.5] - 2026-11-27

### Added

- `/leaderboard dungeons`: the fastest run for every dungeon and difficulty, with the party and how many runs were counted, from the same Console records as the dashboard's dungeon leaderboard. The Solari ranking is now `/leaderboard solaris`.
- Finished suggestions are locked. When a suggestion is marked Added, its update in the thread says the post is now locked, and the bot then locks and closes the post. This works the same whether staff use a button, a command or the Added tag by hand, or the GitHub autopilot moves it. On startup the bot does this once for older posts that were already Added. A post staff locked themselves is left alone, and moving a post back from Added reopens it. Turn it off with `SUGGESTIONS_LOCK_ADDED=false`.
- A staff panel channel for suggestions. Set `SUGGESTIONS_STAFF_CHANNEL_ID` to a private channel, and every suggestion gets a panel there with its title, author, status, the start of the post and the status buttons, so staff can change a suggestion without opening it. A change from that panel posts in the thread exactly like the buttons inside the post do. The panel also follows every change made in the thread or by the autopilot. Older suggestions get their panels at startup, and a deleted post's panel is removed.

### Changed

- Changelog posts now go out version by version, so the bot and dashboard posts for each release sit side by side: Bot 2.0.0, Dashboard 2.0.0, Bot 2.0.1, Dashboard 2.0.1, and so on. If a post fails, the bot stops and retries from there, so a newer release is never posted above an older one. The changelog forum is sorted by creation date to keep that order.
- Changelog posts look cleaner: the title carries the release headline, the card shows the release type and date on one line, the headline as a quote and a short "In this release" overview (for example `✨ Added 3 · 🐛 Fixed 2`), and links to the full changelog and the GitHub release. Note sections get icons, and single-part notes no longer say "part 1 of 1".
- On its first start, 2.0.5 deletes the release posts it made earlier in the changelog channel and posts every release again in the new order and layout. It only removes its own release posts; posts by members and its other posts are never touched. It needs Manage Threads (forum) or Manage Messages (text channel) for this; until it can delete the old posts it posts nothing new and logs what is missing.
- The chatbot's AI model is now downloaded (if it isn't there yet) and loaded as soon as the bot starts, instead of on the first message, so it is ready before anyone asks. The bot is online and answers with its rules while it downloads.

### Fixed

- Proximity chat is now picked up the way the game actually sends it. The game redirects proximity chat to `chat.proximity`, and the bridge now taps the broker's `chat.intercept` feed through a private headers exchange that only lets copies headed for `chat.proximity` through, so whispers, guild and party chat never reach the bot. The speaker comes from the broker-authenticated user, copies are merged so each message is posted once, and the listener is on by default once `CHAT_BRIDGE_PROXIMITY=on`. **The bot's RabbitMQ user needs new permissions** for the `arrakis-chat-filter-*` exchange and `chat.intercept`; the command is under "Proximity chat" in `guides/rabbitmq-discord.md`.
- The chatbot's AI model is kept fully in memory while the bot runs (it is no longer read from disk on demand, so the system can't page it out while the bot is idle). A message that arrives while the model is still loading waits for it (up to 45 seconds, with "typing…" showing) instead of skipping the AI. Before loading, the bot now checks the memory that is actually free next to everything it already uses, so loading the model can't push the server out of memory and restart it.
- `/leaderboard` showed nobody: it looked for a `player_id` in the Console's player list, which names the character id `actor_id`, so every player was skipped. It reads the right id now, and a player list without usable ids is reported as an error instead of an empty ranking.
- `/leaderboard solaris` (and the chatbot's "who's the richest?") now counts Solari kept in the bank. A player's total is their banked Solari Credit plus the Solaris coins they carry, and each row shows both.
- The chatbot's AI model answered from its own out-of-date memory ("I'm not aware of a release date for Dune Part 3"). It now searches first, for any message that isn't small talk (not only questions with a question mark): it reads the opening of the best few Wikipedia articles and the game wiki's best hits, is told to trust those over its memory, and lists the sources under its reply. It only says it doesn't know when the sources don't have the answer.

- 2.0.4 could fail to start (and the updater rolled back to 2.0.3) when `CHATBOT_AI` was on and `CHATBOT_AI_MODEL` had a value it didn't recognise, such as a quoted `"small"`. A mistake in any chatbot AI setting now only turns the AI model off, with a warning in the console that names the setting; the bot and the rest of the chatbot start normally.
- AI settings are read the way panels and `.env` files write them: surrounding quotes and a trailing `# comment` are ignored, `CHATBOT_AI` also accepts `1`/`0`, `yes`/`no` and `on`/`off`, and `CHATBOT_AI_MODEL` also accepts `3b`/`8b`, `hf:owner/repo:quant` and a huggingface.co file link.

## [2.0.4] - 2026-11-27

### Added

- Proximity chat in the Discord chat bridge. Turn it on with `CHAT_BRIDGE_PROXIMITY=on` and nearby chat from the game shows in Discord labelled `[Hagga Basin · Proximity]`, in each map's bridge channel or in its own channel(s) with `CHAT_BRIDGE_PROXIMITY_ROUTES`. It is receive-only and off by default. The bridge picks it up from `chat.map`, and optionally from the broker's `chat.intercept` feed with `CHAT_BRIDGE_PROXIMITY_INTERCEPT=on`. Whispers, guild and party chat are never relayed.
- The chat bridge logs each game chat type the first time it sees it (never the text), so you can check whether your game sends proximity chat through RabbitMQ at all. See "Proximity chat" in `guides/rabbitmq-discord.md`.
- The chatbot can run its own AI model. Set `CHATBOT_AI=true` and the bot downloads a model once from Hugging Face, checks it against its SHA-256, and runs it itself on the CPU with llama.cpp. There is no outside AI service and no API key. The model gets what the bot already knows (the FAQ, taught and learned answers, and web results), its mood and the last few messages, so it can hold a real conversation. FAQ and staff-taught answers are still given word for word, and live facts (levels, storms, server status, weather) still come from the real sources. If the model can't load, runs short of memory or takes longer than `CHATBOT_AI_TIMEOUT_SECONDS`, the chatbot answers with its rules instead. `CHATBOT_AI_MODEL` is `small` (Llama 3.2 3B: give the server about 8 GB of memory, replies in roughly 4 to 10 seconds) or `large` (Qwen 2.5 7B: about 12 GB, roughly 12 to 30 seconds). Other settings: `CHATBOT_AI_MODEL_SHA256`, `CHATBOT_AI_MODEL_DIR`, `CHATBOT_AI_THREADS`, `CHATBOT_AI_CONTEXT`, `CHATBOT_AI_MAX_TOKENS`.
- More things to ask the chatbot, all free with no API key: word definitions (`define melange`, from Wiktionary), the weather anywhere (`weather in London`, from Open-Meteo), news headlines (`tech news`, from BBC News), Steam games with their price and how many people are playing (`steam Dune Awakening`), currency conversion (`100 usd to eur`, European Central Bank rates) and fresh jokes.

### Fixed

- The chatbot now works out what you're actually asking about before it searches. "Who is IShowSpeed from youtube google it" looks up IShowSpeed instead of returning the list of most-subscribed YouTube channels, and phrases like "google", "search for", "who is" and "the youtuber" no longer end up in the search.
- Web answers are only given when the page is really about what you asked; otherwise the chatbot says it couldn't find anything clear. Answers are shorter and read more like a reply in chat.
- The chatbot never answers the same message twice.
- An update that started but never printed its ready line left the update supervisor waiting forever, so that server stopped checking for updates until it was restarted. The supervisor now rolls such a version back after twice `AUTO_UPDATE_HEALTH_SECONDS`. This is what kept dashboards that went from 2.0.1 to 2.0.2 from updating again (2.0.2 never printed the ready line the egg waits for); the updater is shared with the dashboard.

## [2.0.3] - 2026-11-27

### Added

- A homemade chatbot with its own memory and feelings. It runs entirely inside the bot with no outside AI or API key. Ping the bot, reply to one of its answers, or use `/chat ask` to talk to it; a ping always gets a reply. It answers server questions from the FAQ panel, explains which command does what, and looks up your level, the level and Solari leaderboards, the next Coriolis storm, the game server status and what's new in the latest release. It also does quick math, dice, coin flips and small talk, and says so when it doesn't know something.
- The chatbot learns from chat. When a member answers someone's question in a public channel (with a reply, or within 3 minutes), it remembers the question and answer in PostgreSQL, so it keeps them after restarts. When someone later asks something it knows, it answers by itself after a 15-second head start for members, and stays quiet if anyone else answers first or it isn't confident. Learned answers link back to the original message. Deleting a message makes it forget what it learned from it, `/chat optout` stops it learning from you and forgets what it learned from you, and staff can review and remove what it learned with `/chat learned`, `/chat unlearn` and `/chat purge`. Staff can also teach it answers directly with `/chat teach`.
- The chatbot has feelings. Kindness cheers it up, rudeness gets it down (it is hurt, never rude back, and keeps helping), and its mood settles back to calm over a few hours. It answers "how are you?" by how it feels, greets members it likes more warmly, and `/chat mood` shows its mood. Mood and rapport are saved, so they survive restarts.
- The chatbot can look things up online. When it doesn't know an answer, or when you say "search for …", it checks the game wiki, DuckDuckGo instant answers (strict safe search) and Wikipedia, and replies with a short summary and a source link. These are free and need no key. It only sends a search phrase to those fixed sites, never opens links members post, refuses explicit or harmful searches, caches results and is limited to 20 lookups a minute. Settings: `CHATBOT_WEB`, `CHATBOT_WEB_WIKI_URL`, `CHATBOT_WEB_PER_MINUTE`, `CHATBOT_WEB_AUTO` (off, so unasked answers stay offline).
- Chatbot settings: `CHATBOT_ACCESS` (everyone by default), `CHATBOT_CHANNEL_IDS`, `CHATBOT_LEARN`, `CHATBOT_LEARN_CHANNEL_IDS`, `CHATBOT_LEARN_LIMIT`, `CHATBOT_AUTO_REPLY`, `CHATBOT_AUTO_CHANNEL_IDS`, `CHATBOT_AUTO_CONFIDENCE`, `CHATBOT_AUTO_DELAY_SECONDS` and `CHATBOT_AUTO_COOLDOWN_SECONDS`. See `guides/chatbot.md`.

### Fixed

- An automatic update could stop with `Conflict: package-lock.json (modified locally since it was installed)`. npm rewrites that file by itself (for example during an egg reinstall), so it is not a change you made. The updater now always replaces `package-lock.json` and `npm-shrinkwrap.json` with the release's copy instead of stopping. Your own edited files are still protected as before.

- Every console line now keeps the shared layout. A message longer than the console (120 columns inside Pterodactyl, which does not report its width) continues on indented lines under its own scope instead of wrapping under the timestamp, so the metrics line stays readable, and scopes longer than the 12-character column print a short name (`SHARD MANAGER` is now `SHARDS`). The plain `[updater] Update to 2.0.2 is healthy.` line came from the 2.0.1 update supervisor that installed 2.0.2; from 2.0.2 on, the supervisor prints in the shared style.

### Upgrading

- A server stuck on 2.0.1 with this conflict runs the 2.0.1 updater, which does not have this fix yet. Delete `package-lock.json` in the panel's File Manager and restart the server once; the update then installs the newest release and its lockfile.

## [2.0.2] - 2026-11-27

### Added

- Instant updates: the update supervisor can install a new release within about 30 seconds of it being published. Set `AUTO_UPDATE_SIGNAL_URL` to the dashboard's `https://<your dashboard>/api/v2/updates/signal` (the dashboard learns of releases from a signed GitHub webhook) and it checks every `AUTO_UPDATE_SIGNAL_SECONDS` (30 by default). The signal only starts a check early: the release is still fetched from GitHub and verified, and the channel, pin, maintenance window, skipped versions and rollback still apply. Without it, the scheduled check works as before.
- The suggestion assistant now runs itself. It reads the bot and dashboard GitHub repositories every 15 minutes (read-only, with cached requests that respect GitHub's rate limit) and moves matching suggestions forward: an open issue makes it Planned, a pull request or commit makes it In Progress, and a release makes it Implemented. Each move posts its own reply with a link to the work and lists it in the panel. Staff buttons stay as overrides: the autopilot never changes Back burner, Not doing or Added, and never moves a post backwards. Settings: `SUGGESTIONS_AUTOPILOT`, `SUGGESTIONS_GITHUB_REPOS`, `SUGGESTIONS_GITHUB_TOKEN`, `SUGGESTIONS_GITHUB_INTERVAL_MINUTES`, `SUGGESTIONS_AUTOPILOT_THRESHOLD`.
- You can talk to the suggestion assistant. Mention it in a suggestion post and ask for an update, similar posts, a summary or its opinion in your own words; it answers from the post's status, linked GitHub work and discussion, never invents dates, and pings only the asker. New-post replies now quote the key detail of the post, name a very similar earlier post, and ask a follow-up question when a post is short. Summaries open with a plain-sentence recap.
- Older suggestions are caught up once at startup: posts with no assistant panel get their category and Under Review tags and the panel, without pinging anyone (`SUGGESTIONS_CATCHUP`).

### Changed

- The bot, the dashboard and the update supervisor now share one console style: the same `date time ● LEVEL SCOPE │ message · key = value` lines, scope colours and banner (with the version). The console clears on start in a terminal or Pterodactyl, and the update supervisor's lines (`UPDATES`) look like the rest instead of `[updater] ...`. Secrets in more kinds of fields are hidden, and repeated objects no longer break a log line.

### Fixed

- Console colours are back on Pterodactyl. Since 2.0.1 the update supervisor relays the bot's output, so the bot no longer saw a terminal and turned colours off. Colours now stay on inside a Pterodactyl container; `LOG_COLOR=never` or `NO_COLOR` turns them off.

- A server installed with 2.0.0 could not move to automatic updates: its files have no updater, and its `package.json` lacks the release settings the updater reads. Reinstalling such a server from the panel now adds only the verified updater files and `.arrakis/bootstrap.json` (the release settings), changes no existing file, and tells you the startup command to set. The updater then installs the newest release at the next start, keeping `.env`, certificates and your own files.

### Upgrading

- On a server still running 2.0.0: back up PostgreSQL, import the new egg, choose **Reinstall Server**, then set the startup command under **Admin → Servers → Startup** to `cd /home/container && exec node scripts/updater/supervisor.mjs` and restart. Importing an egg does not change the startup command of an existing server. Steps are in `guides/automatic-updates.md`.
- Servers already on 2.0.1 with the updater update by themselves.

## [2.0.1] - 2026-11-26

### Added

- Automatic updates for Pterodactyl. The egg now starts an update supervisor that installs verified releases at startup and on a schedule: stable or prerelease channel, a version pin through `RELEASE_TAG`, a check interval, an optional UTC maintenance window and an optional read-only GitHub token (`AUTO_UPDATE_*`). Each release is checked against its checksum, GitHub's digest and a new per-file manifest, built in a staging folder (including the native `canvas` check) before the bot is stopped, and rolled back if it does not start. Files you changed or added, such as `.env`, certificates and custom folders, are never overwritten; a conflicting update is skipped and each path is logged.
- `CONSOLE_TIMEOUT_MS` sets the Dune Console request timeout (default 30 seconds).
- Changelogs in a forum channel. Point `ANNOUNCEMENT_CHANNEL_ID` at a forum and every release gets its own post, titled like `Bot v2.0.1 release notes`: a short card with the version, date, summary and links, followed by the complete notes split across as many messages as needed, in order. Posts are tagged by product (`Bot`, `Dashboard`) and release type (`Major`, `Minor`, `Patch`); the bot creates missing tags on startup without duplicating existing ones. A text or announcement channel still works: it gets the short card, with the full notes in a thread on it. The bot release is still posted before the dashboard release.
- Suggestion forum assistant: tags new suggestion posts, replies to the suggester with varied wording, lists similar posts, summarizes long discussions, and adds a staff-only status panel (Planned, Working on it, Back burner, Not doing, Added) to each post. Runs locally with no paid AI service.
- `/suggestions` command: `similar`, `summary`, `status`, `panel`, and `feature start`, `link`, `done` and `list` to move every suggestion a piece of work covers to In Progress and then Implemented.
- New optional settings `SUGGESTIONS_FORUM_CHANNEL_ID`, `SUGGESTIONS_AUTO_TAG`, `SUGGESTIONS_STATUS_PANEL`, `SUGGESTIONS_NOTIFY_AUTHOR`, `SUGGESTIONS_CREATE_TAGS`, `SUGGESTIONS_DUPLICATE_THRESHOLD`, `SUGGESTIONS_AUTO_SUMMARY_MESSAGES` and `SUGGESTIONS_BACKFILL_LIMIT`. See `guides/suggestions.md`.

### Fixed

- Slash commands register again once Discord Activities are enabled. Discord adds an Entry Point command for the Activity and rejected the bot's global command sync without it (error 50240), so `/poker` and new or changed commands were not synchronized. The bot now keeps the Entry Point command when it syncs.
- Long changelogs are no longer cut off. On every start the bot checks the releases it has already posted, moves notes out of older cards that held them (such as Dashboard v2.0.0) into the release's thread or post, adds missing parts and corrects changed ones. Correct posts are left alone and a release is never announced twice.
- The release workflow's publish job names the repository for `gh release create`. It has no checkout, so the 2.0.0 release failed with "not a git repository" after a successful build.

### Changed

- Easier-to-read logs. Errors print as one `Name: message` line instead of a JSON block with the stack; set `LOG_LEVEL=DEBUG` to see stack traces. Discord API error messages stay visible in production.
- The `METRICS` line prints every 30 minutes instead of every minute (every sample is still shown with `LOG_LEVEL=DEBUG`). It still prints at once, with a warning, when the gateway or PostgreSQL is down, queries are waiting for a connection, the event loop is slow, Discord rate-limits a request or a circuit opens, and when health changes. `HEALTH_FILE` still updates every interval.
- RabbitMQ chat warns once per distinct connection problem instead of on every retry, repeats a short summary every tenth attempt, and says how many attempts the recovery took.
- Startup logs name the server, the honeypot channel and the ticket panel channel alongside their IDs, and dotenv no longer prints its own banner.
- Dependency updates: discord.js 14.28.1, amqplib 2.4.1, pg 8.23.1, dotenv 18, ESLint 10, Vitest 5.1, and current GitHub Actions versions.
- Dune Console outages are quieter and clearer: individual failed or retried reads are logged at DEBUG, a sustained outage logs one warning (and a summary at most every ten minutes), and recovery logs one line. Failed writes are still warned about and are never retried. Logged routes no longer include player or account IDs.
- Console reads retry with jittered exponential backoff and honour a short `Retry-After`.
- The Pterodactyl egg hides credential variables (`TOKEN`, `CONSOLE_API_KEY`, `ADAPTER_TOKEN`, `API_KEY`, `DATABASE_URL`, `RABBITMQ_URL`, `LAVALINK_PASSWORD`, `AUTO_UPDATE_GITHUB_TOKEN`) from the server owner and subusers; a panel administrator enters them. Reinstalling over an existing installation no longer changes any file.
- The README follows the dashboard's layout; detailed feature documentation moved to `guides/features.md`, and `guides/README.md` lists every guide.
- Code cleanup with no change in behaviour: removed unused exports and an unused request logger, shared the duplicated canvas, record-check and ticket text-escaping helpers, dropped the redundant `@types/amqplib` (amqplib ships its own types) and declared `@sapphire/utilities`, which the bot already imported.
- Stricter handling of untrusted data: in-game chat messages, `CHAT_BRIDGE_ROUTES` and player directory rows are checked field by field instead of being read as untyped JSON. Route IDs written as JSON numbers are now rejected; write them as strings, because 18-digit numbers lose precision in JSON. The audit-log poller's timer no longer passes a promise where Discord.js expects a plain callback, and panels share one accent-colour helper.
- The release workflow starts only for CI runs on `main`, so pushes to pull requests and release branches no longer create a skipped release run.
- Release history starts at 2.0.0: database migration 2 deletes the stored changelog announcement records of 1.x and older releases. No other data is touched.

### Upgrading from 2.0.0

- Reinstall with `RELEASE_TAG` set to `v2.0.1` or `latest`. The new settings are optional.
- Database migration 2 runs on the first start and removes the changelog announcement records of 1.x releases. After it runs, 2.0.0 refuses to start against the database, so take a backup first if you might roll back.
- After the first start, check that the log shows `Global application commands synchronized` with no `50240` error, and that `/poker` appears in Discord.
- To get automatic updates, import the new egg (or change the startup command to `node scripts/updater/supervisor.mjs`) and follow `guides/automatic-updates.md`. Take a database backup first: a release with a database migration cannot be rolled back by the updater alone.
- For the changelog forum, create a forum channel, set `ANNOUNCEMENT_CHANNEL_ID` to it and give the bot View Channel, Send Messages (Create Posts), Send Messages in Threads, Read Message History, Attach Files, Embed Links and Manage Channels (for the tags). The new channel gets one post for each 2.0.x release of both apps, bot first; posts in the old channel are left as they are.
- Credential variables become hidden after re-importing the egg; a panel administrator must check them under **Admin → Servers → Startup**.

## [2.0.0] - 2026-11-25

### Highlights

- Built to stay stable in one busy server: separate database pools, batched archive writes, bounded caches, circuit breakers and cooldowns for slow services, and a bot that keeps running through PostgreSQL outages.
- Security hardening after a full audit: the bot serves only its allowed server, opens no network port, refuses redirects on credentialed requests, bounds upstream responses and never pings by default.
- New `/poker` launches Arrakis Hold'em, a play-money Texas Hold'em Discord Activity hosted by the dashboard, and new `/leaderboard` ranks players by Solari.
- Release announcements for the bot and the dashboard now come from the dashboard's changelog API, labelled by product, with the bot as the only Discord publisher.
- Every panel has a refreshed, consistent look, and published panels update in place.
- Releases ship as a checksummed source archive with a Node.js 24 Pterodactyl egg instead of a container image.

### Upgrading from 1.11.7

- Back up the PostgreSQL database and the server's `.env` first ([guides/operations.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/operations.md)).
- Import the new Pterodactyl egg, set `RELEASE_TAG` to `v2.0.0` or `latest`, and reinstall. The GHCR image is no longer published, so image-based servers must move their configuration to the new egg.
- Set `DASHBOARD_URL` to the HTTPS origin of a dashboard that serves `/api/v2/changelog`. Release announcements still require PostgreSQL.
- Optional settings: `ALLOWED_GUILD_IDS` (defaults to `GUILD_ID`), `DATABASE_POOL_MAX`, `DATABASE_BACKGROUND_POOL_MAX`, `DATABASE_STATEMENT_TIMEOUT_MS`, `RUNTIME_METRICS_INTERVAL_SECONDS`, `HEALTH_FILE` and `MESSAGE_ARCHIVE_RETENTION_DAYS` (off by default; deletions are permanent). See `.env.example`.
- For `/poker`, enable Activities on the bot's Discord application, map the root URL to the dashboard host, and set `POKER_ACTIVITY_ENABLED=true` on the dashboard ([guides/poker.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/poker.md)).
- On first start, migrations run once under an advisory lock and the bot refuses to start against a newer schema. Check that the `METRICS` log line reports `ready=yes`. To roll back, follow the runbook and restore the pre-upgrade backup.

### Added

- Runtime metrics: a one-line health summary every `RUNTIME_METRICS_INTERVAL_SECONDS` (default 60) with event-loop delay, memory, gateway ping, database reachability and pool pressure, archive buffer depth, Discord rate limits and open upstream circuits, plus warnings. Set `HEALTH_FILE` to also write it as JSON for container health checks. The bot still opens no port.
- Versioned database migrations: a `schema_migrations` table, ordered migrations applied once under an advisory lock, and a refusal to start against a schema from a newer release.
- Load and soak tests with latency budgets (`npm run test:load`, also run in CI), weekly grouped Dependabot updates, and an [operations runbook](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/operations.md) with backups, a restore drill, health signals and rollback steps.
- Add `/poker`, which opens Arrakis Hold'em, a play-money Texas Hold'em Discord Activity hosted by the Arrakis Control Dashboard, for up to four players with optional AI opponents. Chips are never Solari. The bot only launches the Activity; if Discord refuses, the member gets a private notice. Requires Activities and a URL mapping on the bot's application and `POKER_ACTIVITY_ENABLED=true` on the dashboard. See [guides/poker.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/poker.md).
- Add a deterministic export of dated bot release history for the dashboard (`scripts/sync-dashboard-changelog.mjs`), with format validation and protection against overwriting unrelated files. It is manual by design so a person reviews public notes; see [guides/changelog-synchronization.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/changelog-synchronization.md).
- Add `/leaderboard`, a public, paginated Solari leaderboard. It ranks players from the Dune Console player directory and per-player `solaris-coin` totals, keeps balances as decimal strings, caches the ranking for five minutes, and binds First/Previous/Next/Last controls to the requester for 15 minutes. It is listed in `/help` under Community & World.

### Changed

- Run as one shard by default (`TOTAL_SHARDS=1`); `auto` is still accepted. One server is always served by one shard.
- Interactions are acknowledged before slow work. Grouped-command role checks read the roles Discord sends with the interaction instead of a REST fetch, `/bot reload` defers first, and lookups that must run before a form opens (ticket, ticket review, player link, voice rename and limit) have a 2-second limit.
- Dune Console and hosting panel calls use a circuit breaker per API area (5 failures open it for 30 seconds), a concurrency limit with a bounded queue, and sharing of identical in-flight reads. `/server status` and storm map reads are cached for 10 to 15 seconds.
- Per-user cooldowns for commands that call slow services: 10 seconds for `/server status`, `/server vps`, `/player list`, `/player profile` and `/backup list`; 30 seconds for update checks; 60 seconds for backup create, import and download.
- Level, leaderboard, achievement and member cards encode their PNGs on a worker thread, and static panel banners are cached, so image work no longer blocks the gateway.
- PostgreSQL outages no longer stop the bot. Startup waits and retries with backoff, and a dropped connection during runtime is logged and replaced on the next query.
- Release announcements always post every new bot release before the dashboard, each product oldest to newest, so the newest release sits at the bottom of the channel and every run posts in the same order. Notes too long for one Discord message continue in up to four follow-up messages ("part 2 of 3") instead of being cut off; one receipt still covers the whole release, so nothing is reposted.
- Stability for one busy guild: separate interactive and background PostgreSQL pools with configurable sizes and statement timeouts (`DATABASE_POOL_MAX`, `DATABASE_BACKGROUND_POOL_MAX`, `DATABASE_STATEMENT_TIMEOUT_MS`); batch message-archive inserts with a bounded buffer that is flushed before edits, deletes and shutdown; skip XP database work inside the per-member cooldown; bound Discord message caches with a sweeper; and add optional archive retention (`MESSAGE_ARCHIVE_RETENTION_DAYS`, off by default).
- Align CI and release security with the dashboard: pin actions, verify merge-queue and V2 pushes, and validate checksummed source artifacts before granting the separate publish job write permissions.
- Replace the bot-specific GHCR image release and egg with a checksummed source archive and Node.js 24 Pterodactyl installer. Existing image-based installations must import the new egg and reinstall or migrate their configuration.
- Read release announcements from the dashboard's public changelog API instead of GitHub. Configure `DASHBOARD_URL` and deploy a dashboard with the API; stale, incomplete, or unavailable data pauses posting and replay. Existing PostgreSQL receipts remain in use.
- Move all changelog handling into `modules/changelog/` with one product registry. Each Discord post now states its product (Discord bot or Web dashboard) under the heading and uses a product-specific accent color, and the bot is the only Discord publisher for both products. Existing headings, receipts and history import are unchanged, so nothing is reposted. Release cards refresh to the new layout on the next panel refresh.
- Validate and bound dashboard release responses, apply HTTP timeouts and bounded caching, and label last-known-good data as stale. Preserve channel locks, durable announcement receipts, deleted-message records, and replay protections; there is no GitHub changelog fallback.
- Release automation checks the package and lockfile versions and attaches a versioned source archive with a SHA-256 checksum to each new release after successful main-branch CI.
- Redesign every Discord panel with a modern look: a shared indigo palette and semantic status colors (`panelStyle.ts`), sentence-case banner text, neutral wording instead of Dune-themed copy and emoji, and newly generated gradient artwork for all 31 images in `data/images/` (reproducible with `node scripts/generate-panel-artwork.mjs`). Image filenames, panel keys, custom IDs, command names, and the in-game bridge name are unchanged, so published panels refresh in place. The roles, rules, and bot-control headings changed; their previous headings are still recognized when importing history. Level cards, the leaderboard card, and announcement cards use the same palette. `createDuneBanner` is now `createPanelBanner`.
- Level role tier and achievement names are unchanged because they mirror existing server roles.

### Fixed

- Security: the bot now leaves any guild outside `ALLOWED_GUILD_IDS` (default `GUILD_ID`), but never leaves anything if none of the allowed guilds is present. Slash commands are registered for guild installs and guild contexts only.
- Security: reject `.` and `..` Dune Console route parameters, refuse redirects on credentialed and attachment requests, bound Dune Console, Discord Adapter and Convoy response sizes, restrict blueprint audit downloads to Discord's CDN, fail the `StaffOnly` precondition closed outside guilds, and default the client to `allowedMentions: { parse: [] }`. See [guides/security-audit.md](https://github.com/RealXKenny/Arrakis-Control-Bot/blob/main/guides/security-audit.md).
- Stop already-running shard processes when a later shard fails during manager startup.
- Bound the one-time release-announcement history import to 10,000 messages. If the limit is reached, stop without marking the import complete or posting announcements, rather than risking duplicates from an incomplete scan.

### Removed

- Remove the in-bot management dashboard work (OAuth, sessions, rate limits, framework bridge and gateway) before launch to reduce the attack surface. The bot no longer listens on any HTTP port and no longer depends on the Discord-Dashboard beta. The code remains in git history for a future, separately reviewed release. Release announcements still read the dashboard's public changelog API through `DASHBOARD_URL`.

### Verification

- Build, lint, typecheck, the full test suite, the load and soak tests, and the production dependency audit pass in CI on Node.js 24.
- Live Discord (including split release posts), PostgreSQL, Dune Console, the Pterodactyl install on Node.js 24, the poker Activity launch, and release publication were not verified before release.
