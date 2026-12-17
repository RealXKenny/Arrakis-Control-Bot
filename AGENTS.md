# Arrakis Control Bot Agent Guide

This file is the repository-wide operating guide for coding agents. It applies to every file below this directory unless a more specific `AGENTS.md` is added deeper in the tree. Keep this document current when architecture, commands, or required checks change.

## Project Overview

Arrakis Control Bot is a production TypeScript Discord bot for Dune: Awakening communities. It uses Node.js 24+, Sapphire Framework 6, Discord.js 14, PostgreSQL, Shoukaku/Lavalink, RabbitMQ, and several HTTPS integrations.

The design is domain-first beneath Sapphire's required piece-store roots. Framework pieces stay thin; domain behavior belongs in modules; external I/O and persistence belong in infrastructure.

## Essential Commands

Run commands from the repository root with PowerShell-compatible syntax.

```powershell
npm install                       # Install or refresh dependencies locally
npm run dev                       # Run one source shard with tsx
npm run dev:watch                 # Run one source shard with automatic restarts
npm run build                     # Clear dist and compile strict TypeScript
npm test                          # Build and run the complete Vitest suite
npm test -- --run <test-file>     # Build and run a focused test file
npm run typecheck                 # Type-check without emitting output
npm run lint                      # Run ESLint with type-aware rules
npm run audit:prod               # Check production dependencies (npm audit --omit=dev)
npm run commands:export          # After npm run build: rewrite data/commands.json (the docs site's command list)
git diff --check                  # Check whitespace and patch integrity
```

Do not start the live bot during routine verification unless the task specifically requires a live smoke test and valid credentials are available. `npm test` already performs a clean build before testing.

## Repository Layout

```text
src/
├── index.ts                              Shard-manager entry point
├── client/                               Client composition and shard runtime
│   ├── ArrakisClient.ts
│   ├── BotApplication.ts
│   ├── logger.ts
│   └── shard.ts
├── commands/                             Sapphire Command store
│   ├── groups/                           Top-level grouped command adapters
│   ├── administration/operations/
│   ├── community/{music,poker,voice}/
│   ├── economy/{leaderboard,market}/
│   ├── general/{help,information}/
│   ├── moderation/{members,messages}/
│   ├── players/{actions,bulk,directory,equipment,inventory,items,progression,reset}/
│   ├── server/{backups,lifecycle,maintenance,monitoring,services}/
│   ├── updates/{game,runtime,stack}/
│   └── world/storms/
├── command-actions/                      Grouped slash-command definitions/actions
│   ├── administration/operations/
│   ├── general/information/
│   ├── moderation/{members,messages}/
│   ├── players/{actions,bulk,directory,equipment,inventory,items,progression,reset}/
│   ├── server/{backups,lifecycle,maintenance,monitoring,services}/
│   └── updates/{game,runtime,stack}/
├── interaction-handlers/                 Sapphire InteractionHandler store
│   ├── community/{onboarding,roles}/
│   ├── help/navigation/
│   ├── leaderboard/navigation/
│   ├── market/navigation/
│   ├── music/
│   ├── players/{bases,blueprints,linking}/
│   ├── system/fallbacks/
│   ├── tickets/{intake,reviews,workflow}/
│   └── voice/
├── listeners/{discord,sapphire}/         Gateway and framework listeners
├── preconditions/{access,rate-limit}/     Command admission policies
├── modules/                               Domain and application behavior
│   ├── audit/
│   ├── chat/
│   ├── community/{donations,faq,onboarding,roles,rules,verification}/
│   ├── help/
│   ├── market/
│   ├── music/
│   ├── players/{administration,bases,blueprints,directory,leaderboard,linking}/
│   ├── releases/
│   ├── server/{backups,health,information,operations,status,usage}/
│   ├── tickets/
│   ├── updates/
│   ├── voice/
│   └── world/storms/
├── infrastructure/                        External drivers and persistence
│   ├── amqp/
│   ├── audio/
│   ├── config/
│   ├── database/{music,tickets,voice}/
│   ├── http/{convoy,discord-adapter,dune-console}/
│   └── rate-limit/
├── support/                               Sapphire/Discord-specific reusable glue
│   ├── access/
│   ├── commands/
│   └── interactions/
├── shared/                                Small framework-neutral primitives
│   ├── actors/
│   ├── discord/
│   └── process/
└── types/discord.d.ts                     Discord client/container augmentation

tests/                                     Mirrors the source ownership boundaries
├── client/
├── helpers/
├── infrastructure/
├── modules/
├── shared/
├── stores/                                Compiled Sapphire discovery tests
└── support/

guides/                                    Operator and feature setup guides
pterodactyl/                               Importable PTDL_v2 bot egg
scripts/updater/                           Update supervisor and verified updater (identical copy of the dashboard's)
data/                                      Bundled runtime/reference data
certificates/                              Local certificate material; never add private keys
.github/workflows/                         CI, updater sync and bot API contract checks, and automatic GitHub release automation
dist/                                      Generated build output; never edit or commit
```

## Layer Ownership

| Layer | Owns | Must not own |
|---|---|---|
| `client/` | Composition, dependency binding, login, shutdown, shard lifecycle | Domain rules |
| `commands/` | Top-level command schemas, preconditions, Discord input extraction, delegation | Raw HTTP, SQL, or substantial business logic |
| `command-actions/` | Grouped subcommand definitions and thin action adapters | Durable state or transport implementations |
| `interaction-handlers/` | Component matching, acknowledgement order, ownership checks, delegation | Reusable domain or persistence logic |
| `listeners/` | Discord/Sapphire event adaptation | Large workflows |
| `preconditions/` | Reusable admission and authorization policy | Presentation logic |
| `modules/` | Domain validation, orchestration, formatting, sessions, and panels | Direct membership in Sapphire stores |
| `infrastructure/` | Configuration, databases, HTTP/AMQP/audio clients, retries, transport parsing | Discord response construction |
| `support/` | Framework-specific factories, routing, registration, and access helpers | Feature-specific business behavior |
| `shared/` | Small deterministic primitives with no domain ownership | Infrastructure or mutable application state |

Dependencies should point inward: pieces may use modules/support/shared; modules may use infrastructure contracts and shared helpers; infrastructure must not import command or interaction-handler pieces. Avoid circular dependencies and convenience imports that reverse these boundaries.

## Sapphire Store Rules

`ArrakisClient` registers four recursive store roots:

| Source root | Sapphire store |
|---|---|
| `src/commands/` | `commands` |
| `src/interaction-handlers/` | `interaction-handlers` |
| `src/listeners/` | `listeners` |
| `src/preconditions/` | `preconditions` |

- Do not place helper modules or barrel `index.ts` files inside a store root; Sapphire can interpret them as pieces. Put reusable code in `modules/`, `support/`, or `shared/`.
- Keep piece names unique across each recursive store.
- Use `registerApplicationCommand`; only the primary shard should synchronize global commands. The `entryPointGuard` listener wraps the global bulk overwrite with `support/commands/preserveEntryPointCommand.ts` so the Discord-created Activity Entry Point command is kept (Discord rejects an overwrite without it, error 50240); do not remove it while `/poker` uses Activities.
- Grouped commands (`backup`, `bot`, `moderation`, `player`, `server`, and `update`) are thin adapters in `commands/groups/`. Add their subcommands through `command-actions/` and `support/commands/groupedCommandCatalog.ts` rather than creating another top-level Discord command.
- When adding or moving pieces, update the relevant tests under `tests/stores/`.
- After adding, removing or changing a command, its options or its default permission, run `npm run build && npm run commands:export` and commit `data/commands.json` (#64). The documentation site's Release Sync builds `bot/command-reference.md` from that file in each released tag without running bot code; `tests/ci/command-export.test.ts` fails while it is stale.

## Paths and Naming

Sapphire pieces follow:

```text
<store-root>/<domain>/<feature>/<piece>.ts
```

Examples:

- `commands/general/help/help.ts`
- `command-actions/server/backups/create-backup.ts`
- `interaction-handlers/tickets/intake/ticket-create-modal.ts`
- `interaction-handlers/market/navigation/market-page-button.ts`

Handler filenames state their role with `-button`, `-menu`, or `-modal`. Services use descriptive domain names such as `ticketService.ts`; repository and transport classes use PascalCase when they represent a class. Match the surrounding convention rather than introducing a new naming scheme.

## TypeScript and Code Style

- Strict TypeScript is mandatory. Do not weaken `strict`, `noUnusedLocals`, or `noUnusedParameters`.
- The package is native ESM (`"type": "module"`) because Sapphire Framework 6 ships as ESM only. Local imports must end in `.js` (`./foo.js`, `./dir/index.js`), JSON imports need `with { type: "json" }`, and use `import.meta.dirname`/`import.meta.filename` instead of `__dirname`/`__filename`. `npm run typecheck` rejects extensionless local imports. Scripts run with `node -e` that load the bot or Sapphire must use `--input-type=module` and `import()`, not `require()`.
- Prefer explicit types at system boundaries. Narrow `unknown` values before use and avoid `any`.
- Keep functions focused, use early returns for invalid states, and preserve existing formatting conventions.
- Await promises or deliberately handle them with `void` plus an error path. Type-aware ESLint rejects floating promises and invalid awaits.
- Use shared limit/formatting helpers instead of duplicating Discord constraints.
- Route framework/client logs through `scopedLogger` with the owning subsystem (`GATEWAY`, `COMMANDS`, `MUSIC`, `VOICE`, `PLAYERS`, `MARKET`, `SERVER`, and so on). Do not embed a second `[SCOPE]` prefix in the message or fall back to the generic Sapphire scope.
- Keep `Dev note:` easter eggs inside executable source code beside real logic. Never place them in file headers or non-code artifacts. Add them selectively, permit more than one in a complex file only when each belongs to its nearby code path, and mix restrained dad jokes with developer and Dune humor.
- Never edit `dist/`; it is recreated by `npm run build`.
- Do not hand-edit `package-lock.json`. Change dependencies with npm so the manifest and lockfile remain synchronized.

## Panel Visual Language

- Use `PANEL_COLORS` and helpers from `shared/discord/panelStyle.ts`; never hard-code hex accent colors in panels. Keep headings sentence-case, prefer neutral wording, and avoid themed emoji.
- Banners come from `createPanelBanner`/`createTicketSupportBanner` in `shared/discord/imageFactory.ts` over the backgrounds in `data/images/`. Regenerate those with `node scripts/generate-panel-artwork.mjs`, keeping filenames stable (the release workflow smoke-checks `panel-welcome.png`). That script rewrites every PNG and the encoder output can drift between machines, so commit only the backgrounds you added or meant to change.
- `createV2Response(components, files, banner)` adds a banner inside the first card when the response has no image of its own. Pass a feature banner (`ResponseBanner`: artwork key, title, subtitle, detail) rather than relying on the generic `temporary` one.
- When renaming a persistent panel heading, keep the old heading as a legacy marker in the panel's `matches` callback.

## Discord Interaction Rules

- Acknowledge every interaction exactly once with `reply`, `deferReply`, `deferUpdate`, or `showModal` before slow I/O.
- Decide whether a response is public or ephemeral from the feature contract. Do not silently change visibility.
- A deferred Components V2 response must set `MessageFlags.IsComponentsV2` on the payload that first supplies V2 top-level components. Deferred visibility flags alone do not declare the edited payload as V2.
- Components V2 messages cannot mix legacy content/embeds with V2 containers. Clear incompatible fields when replacing an old response.
- Discord's 4,000-character Components V2 limit applies to aggregate displayable text across the complete message, not only to each individual component. Use `shared/discord/discordLimits.ts` and split oversized panels into separate messages.
- Use `allowedMentions: { parse: [] }` for generated or external text unless intentional mentions are an explicit requirement.
- Escape or truncate user-controlled and external values before rendering them.
- Bind interactive sessions to the requesting user, enforce expiration, and handle stale controls with a safe response.
- Custom IDs are stable contracts. Register exact IDs/prefixes in `support/interactions/componentCustomIds.ts` and cover new routes in store/routing tests.
- Authorization must be checked at execution time. Hidden commands, disabled controls, or Discord UI visibility are not security boundaries.

## External Data and Persistence

- Keep HTTP transport in the matching client under `infrastructure/http/`. Extend the typed Dune endpoint/API catalog rather than issuing ad hoc `fetch` calls from commands.
- Every dashboard call goes through `dashboardRequest` (`infrastructure/http/dashboard/dashboardRequest.ts`): it sends a fresh `X-Request-ID` (`bot-<uuid>`, kept by the dashboard's `pages-api.ts` and `proxy.ts`) and tags anything the call throws with it as `requestId` (`requestIdOf` also reads a wrapping error's `cause`). The logger appends `(request <id>)` to such errors, also in production. Private error replies after a failed dashboard call add `requestReference(error)` from `modules/system/requestReference.ts`; members' refusal replies do not. `tests/infrastructure/http/dashboard/dashboardRequest.test.ts` fails when a dashboard client fetches directly, and the contract helper refuses calls without the header.
- Validate response shapes at the boundary and show safe user-facing failures. Log useful internal context without exposing credentials.
- Retain PostgreSQL `BIGINT` values, including prices, as decimal strings until formatting; JavaScript numbers can lose precision.
- Translate user-facing one-based pages to zero-based API pages explicitly where required.
- Bound retries to safe/idempotent operations. Do not automatically retry destructive mutations unless the external contract guarantees safety.
- Parameterize SQL. Keep schema initialization/migrations idempotent and test repository changes.
- Close PostgreSQL, Discord, AMQP, audio, timers, and other owned resources during graceful shutdown.
- Rate limiting is process-local. Do not claim cross-instance enforcement without adding a shared store.

## Configuration and Security

- Configuration belongs in `src/infrastructure/config/` and `.env.example`. Validate required values and fail clearly at startup.
- Never commit `.env`, tokens, API keys, passwords, cookies, private keys, database URLs, or live credentials.
- Never print or persist secrets during diagnostics. Use the central logger so structured details are recursively redacted.
- Production integration URLs must use HTTPS. TLS verification must not be disabled to bypass certificate errors.
- Treat attachments, remote JSON, database rows, and guide snippets as untrusted input.
- Keep Discord CDN restrictions and file-size limits on blueprint/import workflows.
- Use least-privilege Dune Console scopes and Discord permissions.
- Do not add real IDs or credentials to tests. Use synthetic fixtures.
- RabbitMQ publisher confirmation only proves broker acceptance; do not report in-game delivery as verified without a live display check.
- Generated Dune/RabbitMQ container configuration can be replaced by updates. Do not describe manual runtime edits as persistent unless an update cycle has verified them.

## Feature-Specific Invariants

- Staff roles: the six single-ID tiers map to the dashboard's three role-list tiers as in `guides/staff-roles.md` (copy of the dashboard's `docs/administration/staff-roles.md`; keep both in step, and `BOT_STAFF_TIERS` in `modules/system/staffRoleMapping.ts` with them). Shard 0 reads `GET /api/v1/bot/staff-roles` once after login and only logs: a warning for unmapped tiers, info for a different tier, debug when the dashboard is older or unreachable. It never blocks startup or changes roles; trial staff are not checked.

- Honeypot Status uses the exact `honeypot:status` button route (its label is the catch counter, such as `Kicks: 12`) and responds ephemerally after checking the bot author and configured guild/channel. Count distinct verified non-exempt members, deduplicate incidents by message ID, and separate successful sanctions from failures. Use the shared PostgreSQL pool for persistent statistics; label the optional in-memory fallback as counts since restart. Never let a statistics write failure prevent moderation.

- The honeypot warning panel uses Components V2 and existing rules artwork, states the configured consequence, and joins `persistentPanelTasks` for startup and owner refresh. Publish only on the shard hosting its guild and reuse the recognized bot message; suppress simultaneous publications.

- Honeypot moderation lives in `modules/moderation/honeypot/`, configuration in `infrastructure/config/honeypot.ts`, and the thin gateway adapter in `listeners/discord/honeypotMessages.ts`. It is opt-in for one exact guild/channel, defaults to softban (ban with a `HONEYPOT_DELETE_MINUTES` purge, then unban), fetches current member roles, exempts owners/staff/moderators (logged, never sanctioned), DMs the member before acting (2-second cap, `HONEYPOT_DM`), and logs outcomes with `allowedMentions: { parse: [] }`. Member text lives in `honeypotCopy.ts`; it is our own wording (the RiskyMH/honeypot project it follows is AGPL, so copy no code or text from it). The log's Unban button (`honeypot-unban:<userId>`) checks Ban Members at click time and expires after 24 hours. Messages from another bot's slash command count against the member who ran it. The warning counter refresh is coalesced to one edit per 10 seconds. Keep its message-ID cache bounded, never shorten existing timeouts, and exclude trap messages from XP and music replies. See `guides/honeypot.md`.

- `/market` is read-only. Preserve decimal-string prices, convert its public one-based page to the API's zero-based page, and show lowest asking price plus configured Buyback guidance.
- `/leaderboard` is a public, read-only Solari ranking in `modules/players/leaderboard/`. It pages `/api/players` (zero-based API pages), reads `/api/players/{playerId}/solaris-coin` with bounded concurrency, keeps balances as decimal strings compared with `BigInt`, and caches one shared snapshot for five minutes. Unreadable balances are counted, never ranked. Controls use the `leaderboard-page:` prefix and are requester-bound for 15 minutes. `/leaderboard playtime` ranks directory rows by `total_playtime_seconds` (`playtimeLeaderboard.ts`, five-minute cache). `/leaderboard pvp` ranks `/api/players/combat?leaderboardLimit=all` rows by kills then fewest deaths (`pvpLeaderboard.ts`, one-minute cache), dropping controller ids and rows with no PvP. The optional live posts (`leaderboardPanel.ts`, one `LEADERBOARD_<BOARD>_CHANNEL_ID` per board: SOLARIS, DUNGEONS, PLAYTIME, PVP) publish one persistent panel per board (`live-leaderboard-<board>`) on shard 0, match only non-interaction bot messages carrying the `Live leaderboard` footer, and edit only when a hash of the shown standings changes; a failed board read keeps the last post.
- The live player list (`modules/players/activity/`, config `infrastructure/config/playerActivity.ts`) reads `/api/players?status=online` and `status=offline` once per `PLAYER_LIST_REFRESH_MINUTES` (default 2) on shard 0 and feeds both outputs from that read: one persistent post (`live-player-list`, matched by its `Live player list` footer, edited only when its render key of names changes; it is skipped when the offline read failed) and the `PLAYER_COUNT_CHANNEL_ID` name. The count channel is renamed only when the name changes and at most once per 5 minutes (`MIN_RENAME_GAP_MS`, under Discord's two renames per 10 minutes), with its own busy guard and never awaited by the post, so renames cannot queue. `SERVER_MAX_PLAYERS` (default 60) is the second number.
- Stat counter channels (`modules/community/stat-counters/`, config `infrastructure/config/statCounters.ts`) rename one locked voice channel per `STAT_COUNTERS` entry every `STAT_COUNTERS_REFRESH_MINUTES` (default 5) on shard 0. Channel IDs live in the shared `bot_persistent_panels` row (guild ID, key `stat-counters`: category ID as message ID, counter channel IDs as JSON in the render key) under its advisory lock; a channel or category is created again only on Discord error 10003, never after a database, permission or network failure. Each channel renames only when its name changed, at most once per `MIN_RENAME_GAP_MS` (5 minutes), with its own busy guard. Each source (Console status, Console online list via `fetchOnlinePlayerCount`, Discord guild counts with `withCounts` plus the cached member list via `countRoster` so bots are left out, message archive `countMemberMessages`) fails on its own and leaves its channels unchanged; two failed status reads show "unknown". `GuildPresences` is requested only with `DISCORD_PRESENCE_INTENT=true` (privileged; login fails if the portal toggle is off); with it `online` shows the online/idle/dnd/offline breakdown, without it Discord's approximate presence count. See `guides/features.md`.
- Offline alerts (`modules/administration/presence-alerts/PresenceAlertService.ts`, config `infrastructure/config/presenceAlerts.ts`, listener `listeners/discord/presenceAlerts.ts`) DM `PRESENCE_ALERT_DM_USER_IDS` (else the watched account itself) when a `PRESENCE_ALERT_USER_IDS` account has stayed offline (or invisible) for `PRESENCE_ALERT_OFFLINE_MINUTES` (default 2). One DM per offline period, reset by any non-offline status (idle and do not disturb count as online); when an alerted account comes back, one back-online DM with the offline length (`PRESENCE_ALERT_BACK_ONLINE`, default true); only presence updates from `allowedGuildIds[0]` count, so members of several servers are not counted twice. Needs `DISCORD_PRESENCE_INTENT=true`; without it `createPresenceAlerts` warns once and stays off. Timers are in memory and cleared on shutdown. DMs use `allowedMentions: { parse: [] }` and the recipient's language via `memberLanguage`.
- Dune patch notes (`modules/updates/patch-notes/`, config `infrastructure/config/patchNotes.ts`, source `infrastructure/http/funcom/FuncomPatchNotesClient.ts`, storage `infrastructure/database/patch-notes/PatchNotesRepository.ts`, table `bot_patch_note_posts` created by its idempotent initializer) read Funcom's articles tagged `patch-notes` from duneawakening.com's WordPress REST API only (fixed origin, `redirect: "error"`, bounded body) every `PATCH_NOTES_CHECK_MINUTES` on shard 0, first check a minute after ready. One thread per article in `DUNE_UPDATES_CHANNEL_ID` (forum post, or channel message plus `startThread` in a text/announcement channel). Every seen article is a row, so nothing is posted twice; a null `thread_id` means not posted yet and a set one means posted (a deleted thread is never reposted). With `PATCH_NOTES_BACKFILL` on (default) the first check of each start pages the whole history (`all()`, 20 per page, `X-WP-TotalPages`, at most 50 pages) and posts every wanted article without a thread oldest first, `POST_PAUSE_MS` apart; bot threads of newer articles are reposted after them and the old thread deleted only when nobody else wrote or reacted there; later checks read the newest ten. With it off the first check posts only the newest article and stores the rest with a null thread, and at most three new threads post per check. Test client notes are stored unposted while `PATCH_NOTES_TEST_CLIENT=off`. A thread is saved with the `partial` hash as soon as it exists so a failure halfway is completed, not reposted. Changed articles (Funcom adds hotfixes in place) are edited in place; the bot's `-# Funcom updated these patch notes` lines name added sections and are excluded from the part sync.
- The self-assignable role panel (`modules/community/roles/`: env defaults in `selfAssignableRoles.ts`, merge/limits/safety in `roleCatalog.ts`, `SelfRoleService.ts`, `/roles` checks in `roleAdmin.ts`, panel in `rolePanel.ts`; storage `infrastructure/database/roles/SelfRoleRepository.ts`, table `bot_self_roles` from its initializer only; command `commands/community/roles/roles.ts`; listeners `selfRoleUpdate`/`selfRoleDelete`) is built from the `ROLE_*_ID` roles plus roles staff add with `/roles`. A stored row overrides or hides (never deletes) a built-in role. Menus are `self-assignable-roles:<group key>` (the bare legacy ID still works for all roles) and replace the member's roles within that group only; `self-roles:mine` and `self-roles:clear` are the buttons. Every click re-reads the catalog; roles that are missing, managed, staff, elevated (`ELEVATED_PERMISSIONS`) or above the bot are never offered, and `/roles add` also requires Manage Roles at execution and a role below the actor's highest (unless owner). Limits: 8 groups, 24 roles per group, 70 roles total, and descriptions drop out before the text limit. The panel's render key is the shown catalog, so role edits refresh it (debounced 5 seconds) without needless edits.
- Member verification is automatic (`modules/community/verification/autoVerify.ts`): `VERIFIED_MEMBER_ROLE_ID` is added on `guildMemberAdd`, on `guildMemberUpdate` when `pending` turns false (listener `verifiedRoleUpdate`), and to members missing it on ready (one at a time, stop after the first refusal). Skip bots, pending members and members who already have it. The captcha panel, `member-captcha` routes and `captchaStore` are gone; `removeVerificationPanel` deletes only the bot's own old "## Verify Your Membership" message in `VERIFY_CHANNEL_ID`.
- Sticky notes (`modules/community/sticky/`: timing, text and card in `stickyMessage.ts`, preset texts in `stickyPresets.ts`, `StickyMessageService.ts`; storage `infrastructure/database/sticky/StickyMessageRepository.ts`, table `bot_sticky_messages` from its initializer only; command `commands/community/sticky/sticky.ts`; listener `listeners/discord/stickyMessages.ts`) keep one Components V2 card at the bottom of each configured text channel. Only member messages count (never bots, webhooks, system messages or the honeypot); a move needs the channel's `min_messages`, waits for `STICKY_QUIET_MS` of quiet (at most `STICKY_MAX_WAIT_MS`) and never comes within `STICKY_MIN_GAP_MS` of the last post, with one busy guard per channel. Post the new copy first, save its ID, then delete the old one (10008 is not an error); a failed send keeps the old copy and the count. Presets use `{#channel-name}` placeholders resolved by channel name at post time; never hard-code channel IDs in them. `/sticky setup` applies each preset to the single text channel named like its key and leaves channels that already have a note. `/sticky` needs Manage Messages, checked at execution; cards use `allowedMentions: { parse: [] }`. See `guides/features.md`.
- `/help` catalogs every command once, uses public Components V2 output, binds controls to its requester, and expires sessions after 15 minutes.
- Persistent panels must update recognized bot messages idempotently, avoid duplicate publication, and recover safely from deleted or partially published messages. Route history-based publishers through `modules/panels/persistentPanel.ts` and the shared-pool `PanelRepository`. Require PostgreSQL, use stable per-channel panel keys (one per message for multipart panels), import existing bot-authored history once with the 10,000-message bound, and fetch saved IDs with `force: true`. Recreate only on Discord error 10008; database/permission/network failures must never trigger a fresh post. Music/storm legacy duplicate cleanup runs only during import. Retain the existing voice, ticket archive, and application-review database IDs.
- The rules panel (`modules/community/rules/`: built-in text, enforcement ladder, zero-tolerance list and appeal window in `rulesCatalog.ts` (`BUILT_IN_RULE_BOOK`), layout in `rulesPanel.ts`, `RULES_CHANNEL_ID`) is several messages packed under the Components V2 limits: panel key `rules` (matched by its heading or the two legacy headings) then `rules-part-<n>` (matched by `-# CRIMSON SKIES RULES PART <n>`, at most `MAX_PARTS`), each with a content-hash render key. Since 2.0.32 the wording comes from the dashboard rule book (`GET /api/v1/bot/rules`, client `infrastructure/http/dashboard/DashboardRulesClient.ts`, last good reading kept through outages): `ruleBook: null`, no feed or a 404 means the built-in rules; any other failure throws so the post is left as it is. Parts a shorter rule book no longer needs are deleted (own messages only, stored rows cleared). `rulesChangeNotice.ts` posts each dashboard change notice once (panel key `rules-change-notice`, render key `revision:<n>`, previous notice deleted, notices older than 7 days recorded but not posted). `rulesRefresh.ts` re-reads every 5 minutes on shard 0 and rebuilds only when the revision or notice changed; the dashboard also queues a `rules panel` refresh job after each save. Staff cite rules by number: append rules at the end of a section, and keep the built-in part count stable (its test pins it).
- Server-information changes must preserve the complete supplied INI content and keep every message below the aggregate Components V2 display-text limit. The Landsraad block is delivered as the attached `crimson-skies-landsraad.ini` (with the one-click script, in the second message) rather than printed; neither message may use `createV2Response`, whose default banner would appear between them.
- The change notice (`clientConfigNotice.ts`) renders `describeChanges` as a `diff` code block: `@@ file › section @@` headers, `+ key=value` to add, `- key=value` to remove, a changed value as its old then new line, values with backticks swapped out so the fence cannot close early.
- The server settings panel (`modules/server/information/serverSettingsPanel.ts`, panel key `server-settings`, config `SERVER_SETTINGS_*` in `infrastructure/config/communityPanels.ts`) is built from the same live reading as the server information panel (`refreshServerPanels` reads once for both every 5 minutes on shard 0), the "at a glance" lines and `readRebootSchedule()`; only the server name override, connect note and mods note are typed by the owner. Never invent server values there: anything not read from the server or set by the owner stays out. Its render key leaves out the "Updated" time.
- The trade rates panel (`modules/market/tradeRatesPanel.ts`, panel key `trade-rates`, `TRADE_RATES_CHANNEL_ID`, `TRADE_RATES_REFRESH_MINUTES` 5 to 120, default 15) reads only `GET /api/exchange/items` (most listed first), `/api/exchange/stats` and `/api/exchange/market` on shard 0, keeps prices as decimal strings, matches only non-interaction bot messages with its marker, edits only when its render key changes and keeps the last post when the item read fails.
- The FAQ (`modules/community/faq/faqPanel.ts`) is three posts with panel keys `faq`, `faq-2`, `faq-3`, matched by `# ❓・CRIMSON SKIES FAQ` and the `-# CRIMSON SKIES FAQ PART 2/3` markers; keep each post under the component and text limits with room for the Translate row. `buildFaqPanel(links)` returns every section in order for the chatbot.
- Player (client) settings live in `modules/server/information/playerConfig.ts`; `resolvePlayerConfig(live)` lays the server's live client lines (dashboard `GET /api/v1/bot/server-config`, `infrastructure/http/dashboard/DashboardServerConfigClient.ts`) over them key by key and never drops a written line. The panel, the attached `crimson-skies-config.ps1`, "Server settings at a glance" (`serverInfoGlance.ts`, one catalog row per line template) and the change notice (`clientConfigNotice.ts`, panel key `client-config-notice`, last announced settings stored as JSON in its render key) all read the resolved settings. `serverInfoRefresh.ts` refreshes them at start and every 5 minutes on shard 0; the two panel messages carry render keys (without the "Updated" time) so they are only edited when what they show changes. When the dashboard feed is set up but has never answered, the refresh fails instead of falling back to the written settings. A changed client setting posts one notice and deletes the previous one; fast build lines stay optional (the script asks).
- `/bank` (`commands/economy/bank/bank.ts`, text in `modules/players/bank/bankCard.ts`, client `infrastructure/http/dashboard/DashboardBankClient.ts`) is the dashboard player bank: `balance` and `withdraw solaris|item`, always ephemeral. The dashboard (`POST /api/v1/bot/bank`) owns the vault and every transfer rule; the bot sends only the requesting member and never retries a withdrawal (its idempotency key is `discord-<interaction id>`, so a repeat resumes the same transfer). Item suggestions are cached per member for 30 seconds; withdrawals are not. Deposits stay on the dashboard. See `guides/features.md`.
- `/market-watch` (#74: `commands/economy/market/market-watch.ts`, text and autocomplete choices in `modules/market/marketWatchCard.ts`, client `infrastructure/http/dashboard/DashboardMarketWatchClient.ts`) edits the member's dashboard Market planner watchlist through `POST /api/v1/bot/market-watch` (`search`, `list`, `add`, `remove`), always ephemeral. The bot keeps no watch state beyond a 20-second per-member cache for the `remove` autocomplete; price checks and DMs stay with the dashboard's alert worker and the reminders feed. Picked item suggestions carry `templateId@grade`.
- `/guild` (#69: `commands/community/guild/guild.ts`, text in `modules/players/guild/guildOverviewCard.ts`, client `infrastructure/http/dashboard/DashboardGuildOverviewClient.ts`) is the dashboard's guild overview (`POST /api/v1/bot/guild-overview`), always ephemeral. The dashboard finds the guild and verifies membership; each section may be `null` (unreadable) and the card says so per line rather than failing the whole reply.
- `/daily` (#72: `commands/economy/daily/daily.ts`, text in `modules/players/streaks/dailyCard.ts`, client `infrastructure/http/dashboard/DashboardStreaksClient.ts`) is the dashboard's login streak, always ephemeral. `POST /api/v1/bot/streaks` (`view` or `collect`) answers like the bank routes through `postBankRequest`; the dashboard owns the streak, the reward ladder and the once-per-character-and-day claim markers, so a repeat or timed-out collect never pays twice. `/daily` collects only when the member is linked, the bank is open and a day is available; a `NOTHING_TO_COLLECT` race falls back to a fresh view.
- `/trade` (#68: `commands/economy/trade/trade.ts`, text, button ids and held answers in `modules/players/trade/tradeCard.ts`, command and button flow in `tradeActions.ts`, handler `interaction-handlers/economy/trade/trade-button.ts`, client `infrastructure/http/dashboard/DashboardTradeClient.ts`) is the dashboard's player trades, always ephemeral. The dashboard (`POST /api/v1/bot/bank-trades`) owns escrow, codes and compare-and-set; the bank and trade clients share `postBankRequest`. `/trade answer` previews first and holds the answer in memory behind `trade-confirm:<token>` (bound to the member, single use, 10 minutes); `trade-accept:<id>:<rev>` accepts only that revision and `trade-cancel:<id>` cancels. A change DMs the dashboard's `notify` member only. `/trade offer` is never retried (key `discord-trade-<interaction id>`).
- `/bounty` (`commands/economy/bounty/bounty.ts`, text in `modules/players/bounty/bountyCard.ts`, client `infrastructure/http/dashboard/DashboardBountyClient.ts`) is the dashboard bounty board: `board`, `post`, `cancel` and `collect`, always ephemeral. The dashboard (`POST /api/v1/bot/bounties`) owns the escrow in the player bank, the kill matching and the strict claim rules; the bot sends only the requesting member and never retries a post (its idempotency key is `discord-<interaction id>`). Poster DMs are `bounty` items in the reminders feed (`formatBountyNotice`). Public claim posts (#73, `modules/players/bounty/bountyClaimPosts.ts`, client `DashboardBountyClaimsClient.ts`, config `BOUNTY_CLAIMS_CHANNEL_ID`) read `GET /api/v1/bot/bounty-claims` once a minute on shard 0, claim `bounty-claim:<id>` in `bot_dashboard_notices` before posting, use character names only and never ping. See `guides/features.md`.
- The Import Base panel (`modules/players/bases/baseImportPanel.ts`, panel key `base-import`, `BASE_IMPORT_PANEL_CHANNEL_ID`; logic and text in `baseImport.ts`; handlers `interaction-handlers/players/bases/base-import-{button,modal}.ts`; client `infrastructure/http/dashboard/DashboardBaseBackupsClient.ts`) sends a member's uploaded base download or base backup to the dashboard (`POST /api/v1/bot/base-backups`), which converts and imports it into the member's own linked character with the website's rules and limits. The bot downloads only from Discord's CDN (`infrastructure/http/discord/discordAttachment.ts`), 64 MiB at most, never converts anything itself and never retries an import (one fresh request id per upload). Always ephemeral.
- Ko-fi thank-you posts (`modules/community/donations/donationThanks.ts`, config `loadDonationThanksConfig` in `infrastructure/config/donations.ts`, client `infrastructure/http/dashboard/DashboardDonationsClient.ts`) read the dashboard's `GET /api/v1/bot/donations` (fed by its Ko-fi webhook) every minute on shard 0 and post one thank-you per payment in `DONATION_ANNOUNCE_CHANNEL_ID` (else the donation panel channel; `off` disables), claimed first in `bot_dashboard_notices` as `kofi:<id>`. Never ping (`allowedMentions: { parse: [] }`), never show a private payment's name, message or Discord account, and escape supporter text.
- The Ko-fi supporter role (`modules/community/donations/supporterRole.ts`, `KOFI_SUPPORTER_ROLE_ID` via `loadSupporterRoleConfig`, opt-outs in `infrastructure/database/donations/SupporterRoleOptOutRepository.ts`, table `bot_supporter_role_optouts` from its initializer, button `supporter-role:remove` in `interaction-handlers/community/donations/`) reads the same feed on shard 0 and gives the role once per public, non-test payment that names a Discord account (claimed as `kofi-role:<id>`), then DMs the member the remove button. A member who pressed it is never given the role again.
- Leveling achievement rewards: `LevelingService` reports every unlocked achievement id to the dashboard (`DashboardAchievementsClient`, `POST /api/v1/bot/achievements`) whenever new ones unlock; the dashboard owns amounts (`ACHIEVEMENT_TIER_REWARDS`), pays each into the player bank once and answers `paid`/`waiting`/`none` per id, shown as a line on the announcement. Achievement ids in `modules/community/leveling/achievements.ts` must match the dashboard's `features/achievements/model.ts`. Refusals from older dashboards, restricted members and other servers are not logged as errors.
- `/server event-attendance` (`command-actions/server/events/event-attendance.ts`, logic in `modules/community/events/eventAttendance.ts`, client `DashboardEventsClient.recordAttendance`) is a voice-channel roll call for a dashboard community event: Staff access in the bot, and the dashboard (`POST /api/v1/bot/events/attendance`) re-checks the presser's dashboard tier (moderator+) and marks only signed-up members present. It never pays; administrators pay attendance rewards into the player bank on the dashboard, which then queues `event-payout` DMs in the reminders feed (`formatEventPayout`). Always ephemeral, counts only. See `guides/features.md`.
- Saved music playlists (#75: rules, names and share codes in `modules/music/musicPlaylists.ts`, command flow in `musicPlaylistActions.ts`, the `/music playlist` subcommand group in `support/commands/musicCommandFactory.ts`, storage `infrastructure/database/music/MusicPlaylistRepository.ts` with the limits passed in as `PLAYLIST_RULES`, table `bot_music_playlists` from its initializer only, `client.musicPlaylists`). Saving runs under a per-member `pg_advisory_xact_lock` so the 10-playlist limit holds; a same-name save (case ignored) replaces and keeps the code; a code clash is retried. Play goes through `MusicService.enqueue` (same channel, voice and all-or-nothing queue limit checks as a request) with tracks as Lavalink loaded them; `find` prefers the member's own name over a code. Only the owner changes or deletes a playlist.
- Music DJ role and vote skip (#76: config `djRoleId` from `MUSIC_DJ_ROLE_ID` in `infrastructure/config/music.ts`, ballot and tally in `modules/music/musicSkipVotes.ts`, rules in `MusicService.action`). The requester and DJs control the current song; Owner-role members and DJs clear or stop. Anyone else's skip is a vote: listeners are non-bot, non-deafened members in the music channel from the voice state cache (the voter always counts), the song skips at `ceil(listeners / 2)` votes, and the ballot belongs to one song id. Roles are fetched with `force: true` on every check. `action` returns the vote message, or undefined for a direct control.
- With YouTube disabled, `/music stop` must clear the persisted current track and queue before fresh SoundCloud playback. Do not assume a source-prefix change makes old encoded tracks playable.
- Preserve the in-game bridge display name `Arrakis Control`; its required hexadecimal RabbitMQ identity is a separate protocol field.
- Game chat relayed to Discord posts through one bot-owned `Arrakis Chat Bridge` webhook per channel (`modules/chat/ChatRelayWebhooks.ts`) under `<player> · <chat>` names (`chatRelayLook.ts`). Fall back to a plain bot line only when Discord clearly refused the webhook post (4xx) or webhooks are unavailable/off (`CHAT_BRIDGE_WEBHOOKS`), never after a 5xx or network error, so a line is never posted twice. Relayed lines and webhook posts keep `allowedMentions: { parse: [] }`. Player icons come from `ChatAvatars` (`CHAT_AVATAR_COUNT`, must match the dashboard's `src/assets/chat-avatars/`) and `infrastructure/database/chat/ChatAvatarRepository.ts` (`bot_chat_avatars`, initializer only, UNIQUE avatar so an icon belongs to one player). Each lookup updates `last_seen_at` and `ChatAvatars` asks again every `CHAT_AVATAR_RECHECK_MS` (1 hour), so active players stay marked as seen. Free icons are used first; once all are taken, the longest-quiet owner idle at least `CHAT_AVATAR_IDLE_DAYS` (30) loses theirs to the new player in one locked UPDATE (`FOR UPDATE SKIP LOCKED`).
- Community leveling uses a `250 × level²` cumulative curve and awards 8–25 base XP for meaningful messages using effort signals, with an atomic short anti-spam window and recent-message fingerprint protection. It awards 15 eligible voice XP per minute independently and ignores bots, webhooks, system messages, DMs, tiny messages, AFK voice, and deafened/suppressed voice members. Boosters receive 2× XP; active server events add another multiplicative 2× for 4× total. Only the highest earned milestone role is retained at levels 1, 10, 20, 30, 40, 50, 60, and 70, and all eight role IDs come from `LEVEL_ROLE_*_ID` environment settings.

- The suggestion assistant lives in `modules/community/suggestions/`, configuration in `infrastructure/config/suggestions.ts`, storage in `infrastructure/database/suggestions/SuggestionRepository.ts` (tables created by its idempotent initializer), and thin adapters in `listeners/discord/suggestion*.ts`, `commands/community/suggestions/` and `interaction-handlers/community/suggestions/`. It is opt-in through `SUGGESTIONS_FORUM_CHANNEL_ID`, requires PostgreSQL, and uses only local classical text analysis (keyword lexicon, TF-IDF similarity, extractive summaries, seeded phrase-bank replies): never add a paid AI API or model download. Status buttons use the `suggestion-status:` prefix, `suggestion-summary` and `suggestion-similar` are open to everyone, and the feature menu `suggestion-feature:<id>:<requester>` is requester-bound for 15 minutes. Staff access (owner, Manage Threads or configured staff roles) is checked at execution. Never remove a member's own category tags; keep applied tags at five or fewer; recreate a post's panel only on Discord error 10008. Status updates may mention only the suggester. The GitHub autopilot (`SuggestionAutopilot`, rules in `githubActivity.ts`, client `infrastructure/http/github/GitHubActivityClient.ts`) is read-only GET with ETags and rate-limit pauses, only moves statuses forward, never changes Back Burner, Not Doing or Implemented, acts on each work link once (`suggestion_work_links`) and caps moves per pass; never log `SUGGESTIONS_GITHUB_TOKEN`. Catch-up posts panels with no mentions. See `guides/suggestions.md`.

- The chatbot lives in `modules/community/chatbot/` (rules in `chatbotIntents.ts`, answers in `ChatBrain.ts`, knowledge in `chatbotKnowledge.ts`, learning rules in `chatbotLearning.ts`, feelings in `chatbotMood.ts`, Discord glue in `ChatbotService.ts`), configuration in `infrastructure/config/chatbot.ts`, storage in `infrastructure/database/chatbot/ChatbotRepository.ts` (tables `chatbot_answers` from migration 3; `chatbot_learned`, `chatbot_optouts`, `chatbot_mood`, `chatbot_rapport` from migration 4), and thin adapters in `listeners/discord/chatbot*.ts` and `commands/community/chatbot/chat.ts`. It is homemade: rule-based intents, the shared local TF-IDF search and phrase banks; never add an outside (hosted) AI API. The only model is the optional in-process one in `infrastructure/ai/LocalLanguageModel.ts` (node-llama-cpp on the CPU, `CHATBOT_AI`, off by default): it downloads only `hf:` GGUF files, verifies the preset SHA-256 (or `CHATBOT_AI_MODEL_SHA256`), checks the container memory limit before loading, runs one request at a time with a timeout, and every failure falls back to the rule-based answer. FAQ and taught answers and live lookups are never routed through the model, and automatic answers never use it. node-llama-cpp's GPU binary packages are replaced with the empty `scripts/stubs/no-gpu-binary` through `overrides` to keep installs small. Its live skills are read-only. FAQ answers are read from `buildFaqPanel()`, so keep FAQ text there. Built-in game facts live in `duneAwakeningKnowledge.ts` (written from awakening.wiki, including release and update dates) and, like FAQ answers, are given as written; the bundled wiki snapshot `data/game-knowledge/awakening-wiki.json` (rebuilt with `scripts/build-game-wiki-snapshot.mjs`, read by `gameWikiSnapshot.ts`, source `wiki`) answers asked questions and feeds the model but never answers unasked or in tickets without the model; the prompt forbids telling players to check the wiki or search themselves; the model's prompt says every question is about Dune: Awakening unless clearly not, and a question with no notes at all is never sent to the model. A ping or a reply to its own plain answer always gets a reply when `CHATBOT_ACCESS` (default everyone) allows; teaching and learned-data management are staff-only, checked at execution. It learns question/answer pairs only in channels `@everyone` can see (or listed channels), never from opted-out members, filters unsafe text, forgets learned rows when either message is deleted, and deletes a member's rows and rapport on opt-out. Unasked answers need a confident match or a read-only lookup, wait `CHATBOT_AUTO_DELAY_SECONDS` and cancel if another member speaks, and respect per-channel cooldowns. Feelings only change wording: it is never hostile and never refuses help. Web lookups go only through `infrastructure/http/web/WebLookupClient.ts` and `WebDataClient.ts` (Wiktionary, Open-Meteo, BBC RSS, Steam, Frankfurter, icanhazdadjoke): fixed HTTPS origins (Wikipedia, DuckDuckGo with `kp=1`, Steam's news API for the game's own announcements, the configured Dune: Awakening game wiki and MediaWiki lore wiki), the search phrase only as an encoded parameter, GET with timeout, size limit, off-origin redirect refusal, a blocked-topic filter, a one-hour cache and a global per-minute budget; never fetch a member-supplied URL, and never save web answers as learned answers. It skips suggestion threads, the honeypot channel and the music request channel, and replies with `allowedMentions: { parse: [], repliedUser: false }`. See `guides/chatbot.md`.
- The AI ticket helper lives in `modules/tickets/assistant/` (decisions in `ticketAssistantBrain.ts`, Discord glue in `TicketAssistantService.ts`), configuration in `infrastructure/config/ticketAssistant.ts` (`TICKET_ASSISTANT`, off by default), the Talk to staff button in `interaction-handlers/tickets/workflow/ticket-assistant-handoff-button.ts` and the listener in `listeners/discord/ticketAssistantMessages.ts`. It borrows the chatbot's knowledge search, web research and local model through `ChatbotService.ticketAdvisor()`; never add a hosted AI API. Its state is the `tickets.assistant_state` column (`off`, `active`, `handed_off`, added by the repository initializer, no numbered migration) and `handOff` is a single conditional UPDATE, so staff are pinged once. Once handed off (member asks, the model says HANDOFF, weak rule matches, reply limit, staff message or claim) it must never answer in that ticket again. It answers only the ticket opener, never pings except the one hand-off role ping, and keeps an in-memory set of active channels so other messages cost no query.

- Ticket category staff roles and answer timers (#77: config `infrastructure/config/ticketRouting.ts`, `CATEGORY_ROLE_KEYS` must cover every `TICKET_CATEGORIES` value (a test checks); storage `infrastructure/database/tickets/TicketWaitRepository.ts`, table `bot_ticket_waits` from its initializer only, after `tickets`, `ON DELETE CASCADE`; `modules/tickets/waits/TicketWaitService.ts`; listener `listeners/discord/ticketWaitMessages.ts`). Tickets store the category label, so map it back with `ticketCategoryValueForLabel` before `ticketCategoryRole`. The category role gets channel access and is the only role pinged on open (`announceTicketToStaff`, skipped while the AI helper will answer first) and on the helper's hand-off. The timer stops at the first message from a staff-tier or category-role member other than the opener, or a claim. Overdue tickets are claimed with one `UPDATE ... FOR UPDATE SKIP LOCKED` before the alert is posted, on shard 0 once a minute, so an alert is never repeated (a failed post is logged, not retried).

- Ticket transcripts on the dashboard (#78: client `infrastructure/http/dashboard/DashboardTicketTranscriptsClient.ts`, `POST /api/v1/bot/ticket-transcripts`; `modules/tickets/transcriptUpload.ts` `TicketTranscriptUploader`, `client.ticketTranscripts`; column `tickets.transcript_url` from the repository initializer). `closeTicket` uploads after `updateTranscript` and before the archive post; every failure answers null and the archive attaches the `.txt` as before, a 404 stops uploads until restart, and transcripts over 7,000,000 bytes are never sent. The returned link must be an `https` `/tickets/<id>/transcript` page on `DASHBOARD_URL`'s origin. A linked archive post has a Link button and only the `.json` file; the closing DM keeps the member's own `.txt` copy.
- Guild chat channels (#81: config `infrastructure/config/guildChatChannels.ts`, `GUILD_CHAT_CHANNELS` off|on|remove, `on` requires `GUILD_ROLES`; storage `infrastructure/database/chat/GuildChatChannelRepository.ts`, table `bot_guild_chat_channels` from its initializer; `modules/chat/guild-channels/` plan and `GuildChatChannelService`, `client.guildChatChannels`). Access is only the guild role from #70 (`bot_guild_roles`); never add another allow overwrite. Shard 0 syncs every 5 minutes (5 creates, 10 writes per pass) and other shards only reload. The bridge listens on `chat.guild.<id>` for the union of the AI guild source and `gameGuildIds()`; `sendToGame` falls back to `sendToGuildChat` only when no map route matches, and relays only members holding `route.roleId`. Sends are never retried.

- Player reports (`modules/tickets/reports/`, storage `infrastructure/database/tickets/PlayerReportRepository.ts`, table `bot_player_reports` from its initializer after the tickets table, client `infrastructure/http/dashboard/DashboardPlayerReportsClient.ts`) are "Report a Player" tickets with their own form (`ticket-create-modal:player-report[:<userId>]`, also opened by the `Report player` user Apps command `commands/community/reports/report-player.ts`). The answers live in the generic ticket columns, shown under `ticketFieldLabels`. Staff buttons `player-report:combat:<id>` and `player-report:verdict:<id>` and the `player-report-verdict-modal:<id>` check staff roles at execution. One verdict per report (conditional UPDATE). A verdict is recorded only and never sanctions anyone; the ticket line never shows the staff note. Verdicts go to `POST /api/v1/bot/player-reports` (id `ticket-<id>`, the dashboard records each once); unsent ones are retried every 10 minutes on the primary shard, and a 404 stops sending until restart.

- `/moderation ban` (`command-actions/moderation/members/ban.ts`) also bans the member's linked character (`modules/moderation/game-ban/linkedCharacterBan.ts`): the Discord Adapter lookup (`getCurrentPlayer` with the target's user ID; player ID = pawn ID, else controller ID, as the dashboard) runs before the Discord ban, then one `POST /api/players/{playerId}/ban` with `confirmation: "BAN PLAYER"`, never retried. A refused Discord ban sends nothing to the game; a failed or impossible game ban leaves the Discord ban and names the `/ban-player` command on the card. Honeypot softbans and AutoMod never ban in game.

- Discord AutoMod rules live in `modules/moderation/automod/automodRules.ts` (config `infrastructure/config/automod.ts`, `AUTOMOD_RULES` off/on/remove, synced from the ready listener). The bot only edits or deletes rules it created whose names start with `Arrakis Control: `; staff-made rules are never touched, and a one-per-server trigger type (spam, keyword preset, mention spam) that staff already have is skipped. `/moderation automod` (`command-actions/moderation/automod/automod.ts`, Manage Server checked at execution) runs the same sync on demand with mode forced on or remove; with no `AUTOMOD_ALERT_CHANNEL_ID` the sync keeps the alert channel already on the bot's rules. The "Known scam links" keyword rule uses `modules/moderation/automod/scamLinks.ts`: entries must never match `discord.com`, `discord.gg`, `discord.gift`, `discordapp.com`, `steamcommunity.com` or `steampowered.com` (a test checks).
- Warning points (`modules/moderation/warnings/`, config `infrastructure/config/warnings.ts`, storage `infrastructure/database/moderation/WarningRepository.ts`, table `bot_member_warnings` from its initializer only; commands `command-actions/moderation/warnings/`). A warning is added under a per-member `pg_advisory_xact_lock`; `reachedStep` applies only the highest step crossed by this warning, never shortens an existing timeout, and the timeout reaches the dashboard through the audit log feed. The warning itself and its removal go through `ModerationFeed.recordDirect` with the interaction id as event id (`warn`, `warning-removed`); an older dashboard's HTTP 400 drops queued warnings and stops sending them until restart so other events still flow.
- Raid mode (`modules/moderation/raid/`: rules in `raidPolicy.ts`, card in `raidPanel.ts`, `RaidModeService.ts` with the `discordRaidGuild`/`discordRaidMember` adapters; storage `infrastructure/database/moderation/RaidModeRepository.ts`, tables `bot_raid_mode`, `bot_raid_mode_channels`, `bot_raid_held_members` from its initializer only, children `ON DELETE CASCADE`; command `command-actions/moderation/raid/raid.ts`). Every change is saved before its Discord call (removed again if Discord refuses), so `off` restores after a restart or a crash. It only raises slowmode, restores a channel only while it still has raid mode's value, reopens invites only if it paused them, and lifts only its own hold timeout (`isOwnTimeout`). Held members are skipped by every verified-role path (`guildMemberAdd`, `verifiedRoleUpdate`, the ready backfill's `isHeld`). Start, end and admit per guild run one at a time (process-local chain); the status card is edited at most every 10 seconds.
- New account review (#80: `modules/moderation/newAccounts/` with the age rule, card, DM and button ids in `newAccountCard.ts`, `NewAccountReviewService.ts` with the `discordReviewGuild`/`discordReviewMember` adapters and the button flow in `newAccountButtons.ts`; config `infrastructure/config/newAccountReview.ts`; storage `infrastructure/database/moderation/NewAccountReviewRepository.ts`, table `bot_new_account_holds` from its initializer only; handler `interaction-handlers/moderation/newAccounts/new-account-review-button.ts`, ids `new-account:approve:<userId>` and `new-account:kick:<userId>`). Off unless `NEW_ACCOUNT_MIN_AGE_DAYS` is set; needs PostgreSQL, the review channel, and the hold role or the verified role (startup fails otherwise). Raid mode's hold comes first in `guildMemberAdd`; held members are skipped by every verified-role path like raid holds. The in-memory hold is set before any await, and joins, leaves and button presses per guild run one at a time. A hold ends only after Discord accepted the role change or kick; Approve needs Moderate Members and Kick needs Kick Members, checked at the press, and the card must be the bot's own message in the review channel.
- Faction roles (#71: rules and the reputation reading in `modules/community/faction-roles/factionRolePlan.ts`, passes in `FactionRoleService.ts`, `/roles factions` in `factionRolesAdmin.ts`, member hide/show on `/factions role:`, storage `infrastructure/database/roles/FactionRoleRepository.ts`, config `infrastructure/config/factionRoles.ts`). The side must stay the same rule as the dashboard faction bar (`features/factions/server/split.ts` `factionSide`). Only the two roles recorded in `bot_faction_roles` are touched; unknown links or unreadable standings never change a member. It reuses `linkFromPlayer` and `mapLimited` from the guild roles service.
- Guild roles (#70: rules in `modules/community/guild-roles/guildRolePlan.ts`, passes in `GuildRoleService.ts`, `/roles guilds` replies in `guildRolesAdmin.ts`; config `infrastructure/config/guildRoles.ts` (`GUILD_ROLES` off/on/remove); storage `infrastructure/database/roles/GuildRoleRepository.ts`, tables `bot_guild_roles` and `bot_guild_role_settings` from its initializer only). Shard 0, every `GUILD_ROLES_REFRESH_MINUTES`. A pass reads every guild and roster from the Console first and changes nothing if any read fails; members whose adapter link is unknown are never changed and keep the roles they hold. Only roles recorded in `bot_guild_roles` are touched (never by name). Links are cached 30 minutes, at most 150 lookups per pass; Discord writes are capped per pass; one pass per server at a time.
- `/notify` (`commands/community/notify/notify.ts`, `modules/community/notify/` with the panel in `notifyPanel.ts` and the shared open/press logic in `notifyActions.ts`, client `infrastructure/http/dashboard/DashboardDmSettingsClient.ts`, handlers `interaction-handlers/community/notify/notify-{open,set}-button.ts`): the member's DM switches, owned by the dashboard (`POST /api/v1/bot/dm-settings`), which filters muted members out of the reminders feed. Always ephemeral; only the presser's own setting is read or written. `notify:set:<kind>:<on|off>` carries the asked state (not a toggle) and each press re-reads the settings and sends the whole list. `DashboardReminderService` adds the `notify:open` button to every DM while `client.dashboardDmSettings` is set. Kind names must match the dashboard's `features/inbox/discord-dms.ts`. Daily digest (dashboard #114): `inbox-digest` feed items carry `digest { day, entries, more }`; `parseDigest` in `DashboardReminderClient.ts` validates each held entry like a feed item of its kind (unreadable ones are counted in `more`), and `formatInboxDigest` writes one line per entry from the per-kind formatters' headlines, kept under 2,000 characters.
- `/lfg` (`commands/community/lfg/lfg.ts`, `modules/community/lfg/`, storage `infrastructure/database/lfg/LfgRepository.ts`, table `bot_lfg_posts` from its initializer only, handler `interaction-handlers/community/lfg/lfg-button.ts`, prefixes `lfg-join:`, `lfg-leave:`, `lfg-close:`). Join and leave are single conditional UPDATEs (the last spot closes the post in the same statement); the role ping is allowed only on the first send and only for mentionable roles or members with Mention Everyone; Close is checked at click time (host, staff role or Manage Messages). Expired posts are claimed with `FOR UPDATE SKIP LOCKED` by the shard holding the guild.

- There is no in-bot web dashboard or HTTP listener; it was removed before the V2 launch. Do not add an HTTP listener without a separate security review. The dashboard's Discord bot page controls the bot by pull: `modules/system/BotModuleSwitches.ts` (client `infrastructure/http/dashboard/DashboardControlClient.ts`, storage `infrastructure/database/control/BotControlRepository.ts`, table `bot_module_switches` from its initializer) asks `POST /api/v1/bot/control` every 15 s on every shard, applies the paused module ids and saves them; message listeners return early with `client.moduleSwitches?.isPaused(<id>)`. Module ids in `BOT_MODULE_IDS` must match the dashboard's `features/bot/control.ts`. A failed check keeps the current switches; a 404 stops asking until restart. The same answer carries jobs (only for the ready primary shard, which sets `takesActions`; run once by `modules/system/dashboardJobs.ts`, outcomes sent back as `results`, restart only after its outcome is reported) and channel/role overrides (saved in `bot_setting_overrides`, applied in `client/shard.ts` by `modules/system/settingOverrides.ts` before `loadEnvironment`, only for keys in `modules/system/botSettingsCatalog.ts`; keep that catalog in step with `.env.example`, a test checks it, and never move staff roles or `ENV_ONLY_SETTINGS` into it). `modules/system/guildDirectory.ts` sends channel/role names and ids, panel labels and setting values to `POST /api/v1/bot/guild` every five minutes from the primary shard.

- The dashboard's owner database viewer reads PostgreSQL through the bot: `modules/system/DatabaseViewer.ts` (shard 0 only, client `infrastructure/http/dashboard/DashboardDatabaseClient.ts`, queries `infrastructure/database/viewer/DatabaseViewerRepository.ts` on the background pool) pulls `POST /api/v1/bot/database` at the dashboard's `pollMs` and answers table lists and row pages in a READ ONLY transaction with a 5-second timeout. No free-form SQL: names are checked against `information_schema` and quoted, filter text is a parameter, credential-named columns are sent as `[hidden]`. Never add a write path. See `guides/database-viewer.md`.

- The bot serves only `ALLOWED_GUILD_IDS` (default `GUILD_ID`) and leaves other guilds on ready and `guildCreate` via `modules/administration/guildAllowlist.ts`, never when no allowed guild is present. `registerApplicationCommand` restricts every command to guild contexts and guild installs; keep it the only registration path.

- Bot/Dashboard release announcements require PostgreSQL and the dashboard changelog API configured by `DASHBOARD_URL`. `ReleaseAnnouncementRepository` uses the shared pool and channel locks; preserve legacy imports, durable repository/version receipts, deleted-message records and replay safety. Only fresh, complete snapshots may send or reset receipts; replay forces a fresh fetch. Dashboard snapshots can lag publication and must be synchronized after releases. No GitHub API fallback is permitted. Changelog posts use `allowedMentions: { parse: [] }` and never ping the announcements role. All changelog handling lives in `modules/changelog/`: `changelogProjects.ts` is the only product registry (dashboard project key, display name, label, receipt repository, accent), `changelogEntries.ts` reads the dashboard API, `changelogCard.ts` renders posts and recognizes old ones, and `changelogAnnouncements.ts` sends, refreshes and replays. Every post names its product in the heading and a product line. Unknown dashboard project keys are skipped until registered. Never rename an existing project's `name` or `repository`; they key the history import and receipts. The dashboard no longer posts changelogs to Discord itself. Discord send and receipt writes are not atomic. A forum `ANNOUNCEMENT_CHANNEL_ID` gets one post per release (receipt = starter message ID = thread ID) tagged by product and Major/Minor/Patch; missing tags are created by name, never duplicated, within the 20-tag limit. A text channel gets a short card plus a notes thread. Notes messages carry a `-# <Product> v<version> release notes, part i of n` label and never the release heading; `repairReleaseAnnouncements` runs once per start and only edits, completes or trims the bot's own notes parts, so it must stay idempotent and never send a second announcement.

- Languages: features write English. `support/i18n/localizeInteractions.ts` (installed by `ArrakisClient`) translates every interaction reply, edit, follow-up, update, modal and autocomplete choice into the member's Discord language (`interaction.locale`, then `guildLocale`, then English) through `shared/i18n/botPhrases.ts`; `registerApplicationCommand` adds German/French description and choice localizations, never name localizations. The one exception is the message "Apps" command **Translate** (`commands/general/translate/translate-message.ts`, `registerMessageContextMenuCommand`): context menus have no description, so its name carries the translations. It translates the target message privately through the phrase catalog first, then `AiMessageTranslator` (the chatbot's local model), and offers a Google Translate link when the model is off or busy; it never pings. When you add or change user-facing text or a slash command description, add or update its row (`[en, de, fr]`, `{0}` for values) in `shared/i18n/phrases/botPhraseRows.ts`; `tests/stores/commandLocalizations.test.ts` fails when a command description has no German or French. Keep custom IDs, select values and other identifiers out of translation. Automatic posts get the shared `translate-post` button from `shared/discord/translateButton.ts` (`publishPersistentPanel` adds it unless `translateButton: false`, and folds it into the render key); the button replies with a private translated copy of the post's text. Dashboard announcements (`modules/system/dashboardJobs.ts`) carry their own `translate-announcement` button instead (on unless the job's `params.translate` is `off`): staff text is not in the catalog, so it goes straight to `AiMessageTranslator` (cached per text and language) with the Google Translate fallback. `BOT_TRANSLATIONS=false` turns reply translation off.
- Interactions: a modal cannot follow a defer, so any lookup before `showModal` must run under `withDeadline(..., PRE_ACKNOWLEDGEMENT_DEADLINE_MS)` from `shared/async/withDeadline.ts` and fall back safely. Grouped-command authorization uses `resolveActingMember` (roles from the interaction payload), not a forced REST fetch. Expensive grouped actions get per-user cooldowns in `support/commands/commandCooldowns.ts`, keyed by legacy name.
- Upstream resilience lives in `infrastructure/http/resilience.ts`: Dune Console and Convoy calls go through a per-area circuit breaker and a concurrency limiter, and Dune GETs share identical in-flight requests. Pass `cacheTtlMs` only for read-only data that may be a few seconds old. Only network errors, 429 and 5xx count as upstream failures.
- Database: pools register an `error` listener so a PostgreSQL restart never crashes the process; startup storage setup retries with `retryWithBackoff`. Schema changes after V2 go into `infrastructure/database/migrations/migrations.ts` as a new, never-edited version; the runner holds an advisory lock and refuses a newer schema. Keep repository initializers idempotent.
- Staff health alerts (`modules/server/health/`: checks and settings in `healthChecks.ts`, posting in `healthAlerts.ts`, started from the ready listener, off unless `HEALTH_ALERT_CHANNEL_ID`) read the Console's status, services and performance each minute and backups every 15 minutes on shard 0. An issue pings once after it has lasted its sustain time and gets one unpinged recovery line; a failed read never clears its issues. The `-# health-open:` / `-# health-clear:` footer lines are the restart record read back from the channel, so keep their format. Checks pause from the daily reboot until `HEALTH_ALERT_REBOOT_QUIET_MINUTES` after it. See `guides/features.md`.
- The bot control center (`modules/administration/control/`: panel in `botControlPanel.ts`, buttons and the `bot-control:panel` menu in `botControlActions.ts`, numbers in `botControlStats.ts`, the 5-minute stats edit in `botControlRefresh.ts`) is owner/Owner-role only, checked on every press. Restart Bot and server start/stop/restart reply with a `bot-control:confirm:<action>` button first; Console writes are never retried. Its Health Check reuses `findHealthIssues` with `readHealthThresholds` (works without `HEALTH_ALERT_CHANNEL_ID`). The stats refresh edits only components (`statsOnly`), never re-uploads the banner, and bounds Console reads to 8 seconds; keep the panel under 40 components (the per-panel menu holds at most 25 labels).
- Link previews (`modules/community/link-previews/`: parsing in `discordLinks.ts`, cards in `linkPreviewCards.ts`, rules in `LinkPreviewService.ts`; config `infrastructure/config/linkPreviews.ts`; listener `listeners/discord/linkPreviewMessages.ts`) answer links to this guild's threads with a description card and links to its messages with a reposted panel. `LINK_PREVIEW_THREADS` (default everyone) and `LINK_PREVIEW_MESSAGES` (default staff) are checked on every message. Never post a preview unless the member and the bot can read the target, the target is not a private thread, and every role that can view the source channel can read the target (`audienceCovered`; sources with member view overwrites and targets with member denies are refused). At most two links per message, one answer per link per channel per minute, `allowedMentions: { parse: [], repliedUser: false }`.
- Duplicate thread cleanup (`modules/administration/threads/duplicateThreads.ts`, recorded IDs from `infrastructure/database/threads/BotThreadRecordRepository.ts`, read-only over `bot_patch_note_posts`, `bot_guide_posts` and `bot_release_announcements`) is the control center's **Duplicate Threads** button. It groups the bot's own public threads by parent and name, keeps every recorded thread (else the oldest), and the first press only lists. `bot-control:confirm:duplicate-threads` scans again and deletes only copies where only the bot wrote and nobody reacted, re-checked just before each delete, at most 100 per press. Never delete a recorded thread, a member-owned thread or one with member activity, and never delete automatically: `duplicateThreadCheck.ts` only runs the scan once, 10 minutes after each start on shard 0, and posts one summary with a `bot-control:duplicate-threads` button in `BOT_CONTROL_CHANNEL_ID` when it finds copies.
- The `/server status` player chart (#90: client `infrastructure/http/dashboard/DashboardPopulationClient.ts`, drawing and lines in `modules/server/status/populationChart.ts`) reads `GET /api/v1/bot/population` alongside the Console calls with an 8-second timeout and never fails the card: any error, a 404 or `population: null` drops the section. Unsampled hours stay blank, never zero. Busiest hours arrive in UTC and are shown as `<t:…:t>` for their next occurrence so each member sees local time.
- Runtime metrics come from `modules/system/RuntimeMonitor.ts`, fed by probes wired in `BotApplication` (also exposed as `client.runtimeMonitor` for the control panel). It logs, optionally writes `HEALTH_FILE`, and opens no port.
- Spice, storm and reboot pings (`modules/world/{spice,storms,reboots}/`) are Components V2 cards with the role ping in their first text line. Spice cards draw `data/images/deep-desert-map.jpg` (copy of the dashboard's Deep Desert preview; the 9x9 grid fills it, row I at the top) in `spiceMap.ts`. Storm and reboot warnings are recognised by their text (`postText`, so old plain-text pings still count) and edited to past tense once their time passes (`settlePast*Alerts`, run at start and once per storm or reboot); keep the `-# <@&role> · N-minute … warning` line, it is the record.
- Game chat warnings (#92: `modules/world/gameChatWarnings.ts`, config `infrastructure/config/gameChatWarnings.ts`, `GAME_CHAT_WARNINGS`) are sent only from `sendStormAlertIfDue`/`sendRebootAlertIfDue` right after a new Discord warning, so the Discord channel history stays the only record and game chat never gets a warning twice or one Discord did not. One `sayInGame` per map from `DiscordGameChatBridge.gameMaps()`, never retried or mirrored back to Discord; `sendGameChatWarning` never throws.
- Canvas: encode dynamic cards with `encodePng` (thread pool) and cache static banners with `RenderCache` (`shared/discord/canvasEncoding.ts`).
- Operations, backups, the restore drill and rollback are in `guides/operations.md`. Load budgets are in `tests/load/`; `npm run test:load` runs the soak.

## Testing Rules

- Add or update tests for every behavior change and regression fix.
- Mirror source ownership under `tests/`; do not hide domain tests in broad integration files.
- Unit-test parsing, validation, formatting, limits, authorization, redaction, pagination, and failure paths without live services.
- Store tests must continue to prove recursive discovery, unique piece names, command registration, handler routing, and container/logger binding.
- Mock only external boundaries. Prefer exercising real domain code and real Discord builder serialization.
- When modifying a Components V2 panel, test both component count and aggregate displayable text.
- The dashboard bot API (`/api/v1/bot/*`) has shared examples in `tests/fixtures/bot-api/`, byte-identical to the dashboard's copy and checked by `tests/infrastructure/http/dashboard/botApiContract.test.ts`. When a dashboard client's request or parsing changes, change the examples in the dashboard first and copy the folder here unchanged. The Updater Sync workflow (`npm run updater:sync:check`) fails when the two copies differ. The Bot API Contract workflow (`.github/workflows/bot-api-contract.yml`) runs this test and the dashboard's `tests/api/bot-api-contract.test.ts` against these examples on every pull request, testing the dashboard at `main` or at an open dashboard pull request with identical examples (`scripts/pick-bot-api-contract-ref.mjs`).
- Chatbot server knowledge (#83: `modules/community/chatbot/serverKnowledge.ts`, pure) turns the rule book (`readRules`, dashboard or built-in) and `dashboardServerConfig` settings into `rule` and `setting` knowledge entries, ranked above `game` and `wiki` and given word for word. `ChatbotService.refreshServerKnowledge` re-reads both every 5 minutes on every shard, keeps the last good reading on failure, and clears the per-guild indexes when the key changes (a generation counter stops an index built from older entries being cached).
- Every image the bot posts needs a description (#84): `setDescription` on each `MediaGalleryItemBuilder`/`ThumbnailBuilder`, and a `description` on each image `AttachmentBuilder`; charts and maps describe their key numbers (`populationChartDescription`, `spiceMapDescription`, `serverUsageDescription`). `tests/shared/discord/imageDescriptions.test.ts` scans `src/` and lists the only non-image attachments allowed without one.
- Discord-to-game text goes through `modules/chat/readableGameText.ts` (#82, pure, `readableForGame`) before `formatDiscordRelay`: mentions resolve from the message's own mention data and caches only (no fetches), custom emoji become `:name:`, links shorten to their host, markup is dropped and attachments/stickers are named, so attachment-only messages now relay. The assistant's own replies use the separate `toGameChatText` in `GameChatAssistant.ts`, which drops mentions and emoji entirely.
- Game chat has shared examples in `tests/fixtures/chat-map/`, byte-identical to the dashboard's copy and checked by `tests/modules/chat/chatMapContract.test.ts`: the exact `chat.map` bodies `encodeMapChat` writes, what `decodeGameChat` accepts or refuses, and the `[Discord] Name: text` line `formatDiscordRelay` writes, which the dashboard parses back. Change them in the dashboard first and copy the folder here unchanged.
- A focused test is useful while iterating, but repository-wide changes require the full suite.

## Documentation Rules

- Update `README.md`, `.env.example`, `guides/`, `CHANGELOG.md`, and this file when the change affects users, operators, configuration, architecture, or agent workflow.
- Keep command names, option names, response visibility, counts, paths, and version references synchronized with code.
- Verify external schemas and deployment state before converting guide placeholders into runnable SQL or shell commands.
- State clearly when live Discord, Dune, RabbitMQ, Lavalink, database, or deployment behavior was not verified.

## Documentation and Pull Request Standards

These rules apply to every pull request, comment, commit message, release note, changelog and document in this repository, and match the Dashboard and Documentation repositories.

### No AI attribution

- Never add Claude, Anthropic or AI branding to project work: no "Generated by" footers, AI signatures, AI co-author trailers, "Requested by" lines, or links to Claude or Anthropic as attribution.
- This covers pull request descriptions and comments, issue comments, review and inline review comments, commit messages, release notes, changelogs, documentation, reports and generated files.
- Commits use the configured project identity (Kenny Cline, `realxkenny@users.noreply.github.com`) with no `Co-Authored-By` trailer for an assistant.
- If a tool appends a footer automatically, remove it before publishing. If it cannot be removed (for example, a proxy re-appends it on every save), report that instead of claiming it is gone.

### Pull request titles and branches

- Release pull requests are titled exactly `Arrakis Control Dashboard — Release X.Y.Z`, `Arrakis Control Bot — Release X.Y.Z` or `Arrakis Control Documentation — Release X.Y.Z`. Do not change a title unless the maintainer asks.
- Release work goes on the release branch of that version (currently `release/X.Y.Z`; the maintainer has also used `version/X.Y.Z`). Check the open release pull request and use its branch.

### Release pull request format

Use `#` for the title, `##` for sections and `###` for subsections. Include only sections that apply and never leave an empty heading.

1. `# Release X.Y.Z — [Title]`
2. `## Version`: version, branch, target branch.
3. `## Overview`: a short explanation and a numbered summary of the changes.
4. One `## #N — [Title]` section per significant issue, with `### Problem and Root Cause`, `### Implementation` (services, file paths, database, environment variables, API, integrations, background jobs, configuration, design decisions), `### API and Compatibility`, `### Security` and `### Testing (Actual Results)`.
5. `## Dependencies / Database / Configuration` (tables where useful).
6. `## Breaking Changes`: say "None" only when verified.
7. `## Testing`: unit, integration, type checking, lint, build, database, CI and manual checks, each marked as passed, failed or not tested.
8. `## Deployment`: steps, migrations, configuration, restarts and rollback.
9. `## Related Changes`, `## Known Limitations`, `## Commits` (verified hashes only).

### Smaller pull request format

Title, then the sections that apply: Overview, Problem and Root Cause, Implementation, Changes Made, Testing, Compatibility / Configuration, Related Issues, Known Limitations, Commits.

### Comment formats

State the purpose first, then short paragraphs, bullets for unordered items and numbered lists for steps.

- **Progress update:** `Status:`, then `Completed`, `Remaining`, `Validation`.
- **Finding or bug report:** `Problem:`, `Root Cause:`, `Impact:`, `Resolution:`, `Verification:`.
- **Code review:** `Finding:`, `Impact:`, `Recommendation:`, naming the file and code.
- **Test results:** `Tests` with one `` `command` — PASS/FAIL `` line each, then `Result:` and `Not Tested:`.

### Markdown

Inline code for commands, file names, paths, variables and identifiers; fenced blocks for multi-line code; tables for structured configuration and comparisons. Use bold only for labels. No emojis, decorative separators or long paragraphs.

### Accuracy

- Never invent implementation details, test results, CI results or commit hashes, and never claim something was deployed or tested when it was not.
- Keep real issue numbers, links and technical explanations; mark anything unverified.
- Do not copy technical details between repositories unless they genuinely apply.

### GitHub safety

- Never merge, close or reopen a pull request, delete a comment, edit another contributor's comment, or change commits, branches, tags, release versions or titles without the maintainer's permission.
- Record the original content before any bulk edit of descriptions or comments.
- A documentation-only cleanup never changes application code.

### Review before publishing

Before saving a pull request description or comment, check grammar and spelling, Markdown, technical accuracy, issue numbers, links and commit hashes, test claims against evidence, repetition, and AI branding. Then re-read the saved version on GitHub.

### Bot specifics

- Release pull requests follow the Dashboard release pull request structure.
- Keep bot-specific implementation, Discord integration, PostgreSQL, configuration and deployment details, and document the actual testing and dashboard compatibility.

## Git and Change Safety

- Inspect `git status` before editing and preserve unrelated user changes.
- Keep changes scoped to the request. Do not reformat or reorganize unrelated code.
- Do not use destructive Git commands (`reset --hard`, forced checkout, clean) unless the user explicitly requests them.
- Never commit, tag, push, publish a release, or open a pull request unless the user asks.
- Before a release, re-read the current version and changelog; do not reuse old test counts, commit IDs, tags, or release metadata.
- `.github/workflows/ci.yml` verifies every pull request, merge-queue entry, manual dispatch, and pushes to `main` and `v2` (release branches through their pull request only), running typecheck, lint, test, audit, and actionlint behind the `verify` gate job. A successful push to `main` triggers `.github/workflows/release.yml`; an unprivileged validation job prepares the egg and checksummed source archive before a separate publishing job receives write permissions.
- A new stable package version and matching non-empty changelog section create a GitHub release containing the egg, source archive, SHA-256 checksum and a per-file `.manifest.json` (`scripts/build-release-manifest.mjs`). The workflow does not build or publish a bot-specific Docker image.
- Regenerate `pterodactyl/egg-arrakis-control-bot.json` with `node scripts/generate-pterodactyl-egg.mjs` when `.env.example` changes. The Node 24 egg installs a release into `/home/container` (a reinstall over an existing install changes nothing) and starts `scripts/updater/supervisor.mjs`, which runs `node dist/src/index.js` as its child and applies verified updates. `scripts/updater/` must stay byte-identical to the dashboard's `scripts/deployment/updater/` (the Updater Sync workflow, `npm run updater:sync:check`, fails when they differ); product settings live in `package.json` `arrakisRelease`. The updater never writes files outside the release manifest and the generated `node_modules`/`dist`, and never overwrites local or unmanaged files. See `guides/automatic-updates.md`.
- Dune Console reads log through `infrastructure/http/dune-console/consoleOutageLog.ts`: DEBUG per failure, one WARN per sustained outage, one INFO on recovery; writes always warn and never retry. Do not add per-request WARN or ERROR logs for recoverable read failures.
- After a successful release, `.github/workflows/dashboard-changelog-sync.yml` opens a dashboard pull request (branch `sync/bot-changelog-<version>`, secret `DASHBOARD_CHANGELOG_TOKEN`) with `docs/changelog/bot.md` from `scripts/sync-dashboard-changelog.mjs` and the dashboard's bot changelog tests moved by `scripts/update-dashboard-changelog-tests.mjs`. It then squash-merges that pull request once every dashboard check passed on its head (`CI / Required Checks` included), pinned to that head, only for its own branch into `main` touching only those three files; anything else leaves it open. Repository variable `DASHBOARD_CHANGELOG_AUTO_MERGE=false` turns the merge off. Dashboards from 2.0.37 serve notes merged to `main` within minutes (`BOT_CHANGELOG_LIVE`), so no dashboard release is needed. Keep that script in step with the shape of those two dashboard tests.
- Do not create a tag manually for an automatic release: an existing `v<version>` tag intentionally causes the release workflow to skip that version.

## Definition of Done

For ordinary code changes, completion means:

1. The requested behavior is implemented at the correct layer.
2. Relevant regression coverage is added or updated.
3. `npm run build`, `npm run lint`, and `npm test` pass.
4. `git diff --check` passes and the final diff contains no unrelated edits.
5. Documentation/config examples are updated when the operational contract changed.
6. The handoff identifies what changed, what was verified, and any live verification still required.

For documentation-only changes, run the most relevant lightweight checks and validate every referenced path/command against the repository. Do not claim a live deployment or integration was tested when it was not.
