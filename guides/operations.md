# Operations runbook

How to run, watch, back up and roll back the bot in production. It assumes the Pterodactyl egg ([guides/pterodactyl.md](pterodactyl.md)) and one PostgreSQL database.

## Start, stop and restart

- Start order: PostgreSQL, then the bot. Lavalink and RabbitMQ can start in either order; the bot reconnects to them.
- If PostgreSQL is not reachable at startup, the bot logs `PostgreSQL is not ready (attempt N)` and retries with a growing delay (2 seconds up to 1 minute) instead of crash-looping. It connects to Discord once the database answers.
- If PostgreSQL restarts while the bot runs, the bot logs that a connection failed and was dropped. The next query opens a new connection. Commands that need the database show their normal "temporarily unavailable" message during the outage.
- Give the server at least 15 seconds to stop. On shutdown the bot writes the message-archive buffer, then closes the database.
- One shard (`TOTAL_SHARDS=1`) is the default and right for one server. Discord always serves one server from one shard, so more shards do not spread its load.

## Health signals

The bot samples its health every `RUNTIME_METRICS_INTERVAL_SECONDS` (default 60). The console shows one `METRICS` line every 6 hours, and at once whenever a sample has a warning (gateway down, PostgreSQL not answering, queries waiting, high event-loop delay, five or more Discord rate limits, or open circuits) or a change in gateway, database or circuit health. With `LOG_LEVEL=DEBUG` every sample is printed. For example:

```
ready=yes | ping=48ms | loop p99=12ms max=40ms | heap=180MB rss=310MB | db=up (interactive 2/10 busy, 0 waiting; background 1/5 busy, 0 waiting) | archive buffer=35 | cached messages=4100 | 429s=0
```

| Signal | Healthy | What to do when it is not |
| --- | --- | --- |
| `ready` | `yes` | `no` means the gateway is down or PostgreSQL is not answering. Check the warnings printed below the line. |
| `ping` | Under 250 ms | Discord or network trouble; usually clears by itself. |
| `loop p99` | Under 200 ms | A warning appears above 200 ms. Interactions may miss Discord's 3-second window. Check for a long job (backups, big panels) and the host's CPU. |
| `db` waiting | 0 | Interactive queries waiting for a connection. Raise `DATABASE_POOL_MAX` (keep the total under PostgreSQL's `max_connections`). Slow queries are logged as `Slow database query`; `DATABASE_SLOW_QUERY_MS` sets the limit (1000; 0 is off). |
| `archive buffer` | Under a few thousand | The archive cannot keep up. A "Dropped N message(s)" error means the 10,000-row buffer filled; check database health. |
| `429s` | Near 0 | Discord REST rate limits in the last interval. Sustained values mean a feature is sending too much. |
| `open circuits` | Absent | The Dune Console or hosting panel failed 5 times in a row; calls to that area fail fast for 30 seconds, then one trial call is allowed. |

Set `HEALTH_FILE` (for example `/home/container/health.json`) to have the bot rewrite the same data as JSON each interval. A container health check can read `ready` from it and treat a file older than three intervals as unhealthy. The bot opens no network port.

## Crash reports for staff

Set `CRASH_REPORT_CHANNEL_ID` (also on the dashboard's **Discord bot** page, under Staff and moderation) to a private staff channel and the bot posts a short **Bot error report** there whenever a command, autocomplete, context menu, button, menu, form or event listener fails with an unexpected error. Each report says:

- **Where:** the command path (`/server broadcast`), the app name, or the button, menu or form id, with ids replaced by `#`.
- **When:** the time of the first failure.
- **Error:** the error's type and message, cleaned the same way.
- Up to five lines of the bot's own stack (file and line in `src/` or `dist/src/`), never library frames or the host's folders.

Member data is left out: no member, channel or server ids, no names, no option values and no message text. Mentions, e-mail addresses, URL query strings and long tokens are removed from the message too.

When the same error happens again in the same place, the bot edits the first report with **Seen: N times** and when it last happened, at most once a minute, instead of posting again. After an hour without it, the next one starts a new report. At most five new reports are posted every 10 minutes; past that, errors are in the log only, with one warning saying so. Grouping is kept in memory, so a restart starts fresh reports. Expired interaction tokens (Discord's 3-second window) are not errors and are never reported, and a crash that stops the bot is only in the log.

The bot needs View Channel, Send Messages and Read Message History there. If it cannot post, the report is dropped with a debug log line; the error itself is always in the log. Empty turns the reports off.

## Tracing a dashboard call

Every call the bot makes to the dashboard sends a fresh request id in the `X-Request-ID` header, such as `bot-3f2a9c1e-…`. The dashboard keeps that id: it logs it on every failed request, sends it back in the response and adds it as `requestId` to error answers. When a call fails, the bot's log line ends with `(request bot-…)`, also in production where the error text itself is hidden, and private error replies for `/server event-attendance`, `/bank`, `/bounty`, event sign-up buttons and base imports end with a small "Request id: `bot-…`" line. To trace a failure a member or staff member reports, search both consoles for that id. The id is random and carries no member data. Refusals the dashboard explains itself (not linked, not enough Solaris, too fast) do not show an id on members' replies.

## Database backups

Back up the bot database daily and before every upgrade. From a host that can reach PostgreSQL:

```bash
pg_dump --format=custom --no-owner --file="arrakis-$(date +%F).dump" "$DATABASE_URL"
```

Keep at least 7 daily and 4 weekly copies somewhere other than the database host. The dump contains archived Discord messages and ticket transcripts, so store it as private data.

### Restore drill

Run this before each major release and after changing the backup setup. Use a scratch database, never production.

1. Create an empty database: `createdb arrakis_restore_test`.
2. Restore: `pg_restore --no-owner --dbname=arrakis_restore_test arrakis-YYYY-MM-DD.dump`.
3. Check the schema version and row counts:
   ```sql
   SELECT max(version) FROM schema_migrations;
   SELECT count(*) FROM tickets;
   SELECT count(*) FROM bot_discord_messages;
   ```
4. Point a test bot (its own token and test server) at the restored database and start it. It must start without a schema error, opening a ticket from the ticket panel must work, and `/level` must show restored levels.
5. Write down the date, dump size, restore time and any problems. Drop the scratch database.

## Upgrades and rollbacks

1. Take a database backup.
2. With [automatic updates](automatic-updates.md) on, restart the server (or wait for the next check); with them off, set `RELEASE_TAG` to the new version and restart. The updater verifies the release, builds it in staging and refuses to overwrite files you changed.
3. Start the bot. It applies pending database migrations under a lock, then starts. Each migration runs in its own transaction.
4. Watch the first few `METRICS` lines.

To roll back by hand, set `AUTO_UPDATE_ENABLED=false`, restore the previous release's files from `.arrakis/backups/` or a fresh install of that version, and restart (automatic updates never downgrade). If the newer release applied a migration, the older bot refuses to start with "The database schema is at version N, but this bot only knows up to M". Restore the backup taken in step 1 (or run the newer release again). This is deliberate: old code must not run against a schema it does not understand.

### What every release is tested with

Before a release is published, CI runs the full test suite on it. That includes an interaction smoke test (#62): every slash command and subcommand, both Apps commands and every button and menu is sent through the bot with a stand-in for Discord and no optional services configured, and the release is blocked if any of them gives no answer, raises an error or is refused. A command or button that crashes on a fresh install, before you have set up the database, the Discord Adapter or the dashboard, is caught there. Developers run it alone with `npm run build && npm run smoke:interactions`.

## Message archive retention

`MESSAGE_ARCHIVE_RETENTION_DAYS=0` (the default) keeps every archived message. A positive value deletes older messages and their edit history in batches every hour. Deletion cannot be undone, so take a backup first and choose the period with your moderators.

## Automatic cleanup of old data

Once a day, in the hour set by `DATA_CLEANUP_HOUR` (New York time, default `4`; `off` turns it off), the bot removes finished records it no longer needs (#144). Each kind has its own keep period in days; `0` keeps that kind forever.

| Setting | Default | Removes |
|---|---|---|
| `DATA_CLEANUP_GIVEAWAYS_DAYS` | 90 | Ended giveaways, with their entries and rerolls, that ended longer ago than this. |
| `DATA_CLEANUP_POLLS_DAYS` | 90 | Closed polls and their votes. |
| `DATA_CLEANUP_LFG_DAYS` | 30 | Closed `/lfg` posts. |
| `DATA_CLEANUP_BROADCASTS_DAYS` | 365 | The log of finished `/server broadcast` messages. |

Nothing still running is touched: open giveaways, polls and groups stay, and a broadcast the bot stopped in the middle of stays in the log. Finished reminders need no cleanup, because each reminder is deleted when it is sent, and archived messages keep their own setting (below). Deleted rows cannot be restored except from a backup, and the old posts in Discord stay as they are (their buttons were already turned off when they ended or closed).

Only the primary shard runs the cleanup. It records each day in `bot_data_cleanup_runs` (created on start, kept 90 days) before deleting, so it runs once a day even after a restart in that hour or with a second process. Deletes go in batches of 500 rows on the background database pool, at most 20,000 rows of each kind a night, so a large first backlog is spread over a few nights. If one kind fails, the log says so, the others still run, and the next night tries again. If the bot is offline for the whole hour, that day is skipped and the next night removes everything due by then. Each run logs one line, for example `Data cleanup for 2027-06-10 removed 3 giveaways, 2 LFG posts.`, and needs `DATABASE_URL`.

## Before launch

- Turn off **Public Bot** in the Discord developer portal. The bot also leaves any server not in `ALLOWED_GUILD_IDS`.
- Rotate the bot token, Dune Console key and database password if they were ever shared outside the deployment secrets.
- Confirm on the Discord Adapter service that player-link codes are single-use, expire and have an attempt limit.
- Run the restore drill once.
