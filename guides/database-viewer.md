# Database viewer

The dashboard's owners can browse this bot's PostgreSQL read-only on the dashboard's **Owner > Database** page
(dashboard 2.0.40 or later). The dashboard never connects to PostgreSQL and the bot still has no HTTP listener: the bot
fetches the owner's requests from the dashboard and sends the answers back.

## How it works

- Shard 0 asks `POST /api/v1/bot/database` for waiting requests every 15 seconds, and every 2 seconds while an owner
  has the PostgreSQL tab open (the dashboard says which in `pollMs`). Answers go back on the very next check.
- Each request runs on the background pool inside a `READ ONLY` transaction with a 5-second statement timeout
  (`infrastructure/database/viewer/DatabaseViewerRepository.ts`). Nothing is ever written.
- There is no free-form SQL. The dashboard can ask for the table list, or one page (25, 50 or 100 rows) of a table,
  sorted by one column and optionally filtered to rows where one column contains some text. Table and column names
  are checked against `information_schema` before they are quoted into the query; the filter text is a parameter.
- Columns whose name looks like a credential (password, secret, token, API key, private key, credential) are sent as
  `[hidden]` and cannot be filtered on. Long text is cut at 4,000 characters and binary values are sent as their size.
- A refused or failed request reaches the owner as a short error. The dashboard keeps requests and answers for ten
  minutes and shows each answer only to the owner who asked.

## Requirements

`DATABASE_URL`, `DASHBOARD_URL` and `DASHBOARD_API_TOKEN` (the dashboard's `BOT_API_TOKEN`). No new setting. With an
older dashboard (404) the bot stops asking until it restarts. On the dashboard, owners only, with the admin step-up
before any rows are shown; every page of rows is written to the dashboard's audit log.
