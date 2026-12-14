# Bot API contract examples

These files are the shared examples for the dashboard's bot API (`/api/v1/bot/*`, Bearer `BOT_API_TOKEN` on the dashboard, `DASHBOARD_API_TOKEN` on the bot). The same files live in both repositories and must stay byte-identical:

- Dashboard: `tests/fixtures/bot-api/`, checked by `tests/api/bot-api-contract.test.ts`. Each route, given what its feature returns, must answer exactly the example response, and must accept each example request the bot sends.
- Bot: `tests/fixtures/bot-api/`, checked by `tests/infrastructure/http/dashboard/botApiContract.test.ts`. Each dashboard client must parse every example response without dropping anything, and must send exactly the example request.

## Format

One file per route, named after it. Each file has the route's `method` and `path`, and named `examples`. An example has the `query` (GET) or JSON `request` body (POST) the bot sends, the HTTP `status`, and the JSON `response` the dashboard answers. Refusals leave out `requestId`, which the dashboard's API wrapper sets fresh on every refused request. Every ID, name and URL is synthetic (`https://dashboard.example.com`).

`/api/v1/bot/world` has no example because the bot does not call it; the bot reads spice fields from `/api/v1/bot/spice` instead.

## Changing the contract

1. Change the example here, in the dashboard, and make the dashboard test pass.
2. Copy the whole folder to the bot's `tests/fixtures/bot-api/` unchanged and make the bot test pass.
3. Ship a dashboard that still answers older bots, or a bot that still reads older dashboards, as both apps already do for each new route (an older dashboard answers 404).

To compare the two copies, run either repository's contract test with the other checkout's path set: `ARRAKIS_BOT_DIR=../Arrakis-Control-Bot npm test -- tests/api/bot-api-contract.test.ts` in the dashboard, or `ARRAKIS_DASHBOARD_DIR=../Arrakis-Control-Dashboard npm test -- tests/infrastructure/http/dashboard/botApiContract.test.ts` in the bot. Without the variable the comparison is skipped.

The Updater Sync workflow in both repositories also compares the two copies every day, on pushes to `main` that change them and on pull requests that touch them (`npm run updater:sync:check`, or `npm run updater:sync:check -- <other-checkout>` locally). A pull request passes while an open pull request in the other repository carries the identical copy, so change both together.

The Bot API Contract workflow in both repositories runs both contract tests on every pull request, on pushes to `main` and every day: its own test, and the other repository's test with this folder copied over the other repository's copy. The other repository is checked out at `main`, or at the head of an open pull request there that carries the identical folder, so an example change that the other app cannot handle fails in both repositories.
