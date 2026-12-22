# Command groups

The bot registers 14 top-level commands. Related actions are subcommands; options and access checks are preserved. Restart to synchronize the command list and remove retired standalone names.

| Previous command | New command | Access |
| --- | --- | --- |
| `/reload` | `/bot reload` | Owner |
| `/info` | `/bot info` | Everyone |
| `/ping` | `/bot ping` | Everyone |
| `/userinfo` | `/bot userinfo` | Everyone |
| `/ban` | `/moderation ban` | Staff |
| `/unban` | `/moderation unban` | Staff |
| `/kick` | `/moderation kick` | Staff |
| `/timeout` | `/moderation timeout` | Staff |
| `/purge` | `/moderation purge` | Staff |
| (new in 2.1.1) | `/moderation warn` | Staff |
| (new in 2.1.1) | `/moderation warnings` | Staff |
| (new in 2.1.1) | `/moderation unwarn` | Staff |
| (new in 3.0.1) | `/moderation case` | Staff |
| (new in 3.0.1) | `/moderation cases` | Staff |
| (new in 2.1.1) | `/moderation automod` | Staff (Manage Server to change rules) |
| (new in 2.1.1) | `/moderation raid` | Staff (Manage Channels to turn it on or off, Moderate Members to let someone in) |
| (new in 2.1.1) | `/moderation slowmode-schedule` | Staff (Manage Channels) |
| (new in 2.1.1) | `/moderation allowed-links` | Staff (Manage Channels) |
| (new in 2.1.1) | `/moderation message-log` | Staff |
| `/event-attendance` | `/server event-attendance` | Staff |
| (new in 2.1.1) | `/server lfg-templates` | Staff |
| (new in 2.1.1) | `/server chat-relay` | Staff (Manage Channels) |
| (new in 2.1.1) | `/server broadcast` | Staff |
| `/ban-player` | `/player actions ban` | Owner |
| `/kick-player` | `/player actions kick` | Owner |
| `/player-ban-status` | `/player actions ban-status` | Owner |
| `/repair-login-queue` | `/player actions repair-login-queue` | Owner |
| `/spawn-player-vehicle` | `/player actions spawn-vehicle` | Owner |
| `/teleport-player` | `/player actions teleport` | Owner |
| `/unban-player` | `/player actions unban` | Owner |
| `/kick-all-online` | `/player bulk kick-all-online` | Owner |
| `/players` | `/player list` | Everyone |
| `/profile` | `/player profile` | Everyone |
| `/augment-player-item` | `/player equipment augment-item` | Owner |
| `/refuel-player-vehicle` | `/player equipment refuel-vehicle` | Owner |
| `/repair-player-gear` | `/player equipment repair-gear` | Owner |
| `/repair-vehicle-decay` | `/player equipment repair-vehicle-decay` | Owner |
| `/delete-inventory-item` | `/player inventory delete-item` | Owner |
| `/modify-inventory-item` | `/player inventory modify-item` | Owner |
| `/add-player-xp` | `/player items add-xp` | Owner |
| `/give-item-id` | `/player items give-item-id` | Owner |
| `/give-item` | `/player items give-item` | Owner |
| `/give-items` | `/player items give-items` | Owner |
| `/refill-player-water` | `/player items refill-water` | Owner |
| `/set-skill-module` | `/player items set-skill-module` | Owner |
| `/set-skill-points` | `/player items set-skill-points` | Owner |
| `/add-faction-reputation` | `/player progression faction-reputation` | Owner |
| `/add-player-currency` | `/player progression add-currency` | Owner |
| `/add-player-intel` | `/player progression add-intel` | Owner |
| `/add-specialization-xp` | `/player progression specialization-add-xp` | Owner |
| `/assign-player-faction` | `/player progression assign-faction` | Owner |
| `/complete-journey-node` | `/player progression journey-complete` | Owner |
| `/complete-tutorial` | `/player progression tutorial-complete` | Owner |
| `/grant-all-keystones` | `/player progression keystones-grant-all` | Owner |
| `/max-specialization` | `/player progression specialization-max` | Owner |
| `/reset-all-keystones` | `/player progression keystones-reset-all` | Owner |
| `/reset-journey-node` | `/player progression journey-reset` | Owner |
| `/reset-specialization` | `/player progression specialization-reset` | Owner |
| `/reset-tutorial` | `/player progression tutorial-reset` | Owner |
| `/unlock-crafting-recipe` | `/player progression unlock-recipe` | Owner |
| `/unlock-player-research` | `/player progression unlock-research` | Owner |
| `/clean-player-inventory` | `/player reset clean-inventory` | Owner |
| `/reset-player-progression` | `/player reset reset-progression` | Owner |
| `/backups` | `/backup list` | Everyone |
| `/configure-auto-backup` | `/backup configure-auto` | Owner |
| `/create-backup` | `/backup create` | Owner |
| `/delete-all-backups` | `/backup delete-all` | Owner |
| `/delete-backup` | `/backup delete` | Owner |
| `/download-backup` | `/backup download` | Owner |
| `/import-backup` | `/backup import` | Owner |
| `/restore-backup` | `/backup restore` | Owner |
| `/restore-system-backup` | `/backup restore-system` | Owner |
| `/restart-server` | `/server restart` | Owner |
| `/start-server` | `/server start` | Owner |
| `/stop-server` | `/server stop` | Owner |
| `/cleanup-build-cache` | `/server cleanup-build-cache` | Owner |
| `/cleanup-images` | `/server cleanup-images` | Owner |
| `/fix-network` | `/server fix-network` | Owner |
| `/servers` | `/server vps` | Everyone |
| `/status` | `/server status` | Everyone |
| `/restart-service` | `/server restart-service` | Owner |
| `/services` | `/server services` | Owner |
| `/apply-game-update` | `/update game apply` | Owner |
| `/auto-update-status` | `/update game auto-status` | Owner |
| `/check-game-update` | `/update game check` | Owner |
| `/configure-auto-update` | `/update game configure-auto` | Owner |
| `/fix-steamcmd` | `/update runtime fix-steamcmd` | Owner |
| `/repair-runtime` | `/update runtime repair` | Owner |
| `/apply-stack-update` | `/update stack apply` | Owner |
| `/check-stack-update` | `/update stack check` | Owner |

`/help`, `/level`, `/achievements`, `/music`, `/voice`, `/market` and `/storm` remain available. `/market-history item:<name> [grade]` shows how an item's lowest asking price moved over the last five days (price now, low, high, change and an hourly chart), from the dashboard's price history; it needs `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and dashboard 2.0.36, and answers privately unless `public:true`. `/remind me in:<time> what:<text>` sets a personal reminder from 1 minute to 365 days away (`10m`, `2h30m`, `1d`, `1 week`, `an hour`, `half an hour`), posted in the same channel with a ping or by direct message with `private:true`; `/remind list` shows yours and `/remind cancel` removes one (it suggests your reminders as you type), and `/remind clear` cancels all of yours. You can also ask the chatbot: "@bot remind me in 10m to check the harvester" or "remind me to refuel in 2 hours" sets the same kind of reminder. Delivered reminders, in a channel or by direct message, have Snooze 10 min and Snooze 1 h buttons that only their member can use. Each member can have 25 waiting, and reminders survive restarts (they need `DATABASE_URL`). Staff with Manage Roles use `/roles guilds action:<status|on|off|sync> [min-members]` to manage the automatic in-game guild roles; see [features.md](features.md#guild-roles). `/roles factions action:<status|on|off|sync>` does the same for the Atreides and Harkonnen roles from faction reputation, and members hide or show their own with `/factions role:<Hide my faction role|Show my faction role>`; see [features.md](features.md#faction-roles). `/notify` opens a private panel to turn each kind of bot DM on or off (upkeep, market and bounties, reminders, storms, events, friends, weekly summaries); the same switches are in the dashboard's notification settings, and every dashboard DM has a **Notification settings** button that opens it; see [features.md](features.md#choose-your-dms-notify). `/trade offer [solaris] [item] [quantity] [partner]` offers Solaris or an item from your player bank to another player and gives you a code (sent to `partner` by DM when you name one), `/trade answer code:<code> [solaris] [item] [quantity]` shows what the code offers and answers it with what you give once you press **Confirm**, and `/trade list` shows your recent trades with **Accept** and **Cancel trade** buttons; every answer is private; see [features.md](features.md#player-trades-trade). `/market-watch add item:<item> [below] [above] [grade] [cooldown]` gets you a DM when an item's lowest market price reaches yours, `/market-watch list` shows your alerts and `/market-watch remove` drops one; item names and your watches autocomplete as you type, and the alerts are the same ones as on the dashboard's Market planner; see [features.md](features.md#market-price-alerts-market-watch). `/guild` shows your in-game guild at a glance (who is online, the guild bank, this week's guild wars standing and the next operations), privately; see [features.md](features.md#your-guild-guild). `/whereami` shows where your own character is (the nearest named place, the map, the coordinates and a live map link) while you are online or for 15 minutes after you log out, privately; see [features.md](features.md#where-am-i-whereami). `/language [language]` picks the language the bot and the dashboard use for you (or **Automatic** to follow Discord), or shows your current choice without an option, privately; see [features.md](features.md#pick-your-language-language). Staff run community polls with `/poll create question: answers: duration: [role:] [channel:]` (answers separated by `;`, one vote per member that can be moved until the poll closes), `/poll end`, `/poll results` and `/poll list`; results show under the post and on the dashboard's Community events page; see [features.md](features.md#community-polls). `/friends add player:<name>` follows a player so you get a DM when they log into the game (up to 20), `/friends remove` and `/friends list` manage who you follow, `/friends alerts state:<On|Off>` pauses or resumes every friend alert, and `/friends hide` / `/friends show` stop or allow others following your own linked character; every answer is private; see [features.md](features.md#friend-online-alerts-friends). `/crowd-alerts quiet players:<number>` and `/crowd-alerts busy players:<number>` DM you when the number of players online drops to or below, or rises to or above, your number (at most one alert a day), `/crowd-alerts show` lists them and `/crowd-alerts off` turns them off; every answer is private; see [features.md](features.md#server-busy-and-quiet-alerts-crowd-alerts). `/daily` shows your daily login streak (current and best, whether today counts yet, when the streak day ends and what the next day pays) and collects every earned streak day into your player bank; it is private and the streak is the dashboard's own; see [features.md](features.md#daily-streak-daily). `/season` shows your season pass (level, points, the next reward and which rewards you have claimed) with a button to the full track on the dashboard, privately; see [features.md](features.md#season-pass-season). `/changelog [product] [version]` shows the release notes of the bot (default) or the dashboard, newest first, with version suggestions as you type and links to the full notes and the GitHub release. `/roadmap [status]` lists what is in development, testing and planned for both, with links to each entry. Both read the dashboard and need `DASHBOARD_URL`. `/poker` opens the play-money poker Discord Activity; see [poker.md](poker.md). `/chat ask` talks to the homemade chatbot, `/chat mood` shows how it feels, and `/chat optout`/`/chat optin` control whether it learns from you; staff use `/chat teach`, `/chat taught`, `/chat forget`, `/chat learned`, `/chat unlearn` and `/chat purge`; see [chatbot.md](chatbot.md). `/level rank` shows a member's message/voice activity card and `/level leaderboard` renders the server's top ten as an avatar-backed image. `/achievements [member]` shows recorded achievement unlocks and progress toward every Bronze, Silver, and Gold tier; omit `member` to view your own. The eight `.env`-configured roles are earned only at milestone levels 1, 10, 20, 30, 40, 50, 60, and 70. Level-ups and Bronze/Silver/Gold message, voice, and level achievements are posted with dedicated images to `LEVEL_ANNOUNCEMENT_CHANNEL_ID`. Manage Server members configure double-XP windows with `/level event schedule|status|stop` and inspect reward-role readiness with `/level roles status`. Music and voice retain their existing subcommands and panel controls. `BOT_CONTROL_CHANNEL_ID` publishes an owner-only Discord control center for health, panel refreshes, module reloads, service resynchronization, and confirmed bot restarts.

## Game catalogs

Use `/player catalog` to search all eight bundled reference datasets. Item grants, skill modules, vehicles/templates and journey nodes offer autocomplete. See [catalog details](../data/README.md). Owner-only actions retain their permissions.

`/server-usage` shows all four Convoy resource graphs, with server selection, period and aggregation options.

After global registration succeeds, startup removes server-specific slash command copies owned by this bot, including old names and duplicate group names. Cleanup verifies that the current global command list is present first. Context menus and commands belonging to other applications are unaffected. A `[COMMANDS]` startup summary reports removals and any failed operations.
