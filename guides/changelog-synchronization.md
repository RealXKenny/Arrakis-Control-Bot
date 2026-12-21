# Bot release history export

After a bot release has been published, the **Dashboard Changelog Sync** workflow (`.github/workflows/dashboard-changelog-sync.yml`) opens a dashboard pull request with the new notes and squash-merges it once the dashboard's checks pass. The public notes are reviewed where they are written, in the bot's release pull request; a failed check or an unexpected change leaves the dashboard pull request open for a person.

To do the same by hand, run these from the bot repository against a dashboard checkout of `main`, then format and open a dashboard pull request:

```powershell
node scripts/sync-dashboard-changelog.mjs <dashboard-worktree>
node scripts/update-dashboard-changelog-tests.mjs <dashboard-worktree>
# in the dashboard checkout:
npx prettier --write docs/changelog/bot.md tests/unit/release/public-api.test.ts tests/browser/changelog.spec.ts
```

`sync-dashboard-changelog.mjs` writes `docs/changelog/bot.md`. The destination must already contain `docs/changelog/`. The bot changelog remains the source of truth; the dashboard root changelog remains reserved for dashboard releases.

The script excludes the Unreleased section, validates dated stable version headings and rejects duplicate versions. It creates a temporary file before replacement, leaves an unchanged export alone, and refuses to overwrite a destination without its generated-file marker. Remove a leftover `.tmp` file only after checking that another synchronization is not running. Review the exported public notes before publication. A changelog heading is not proof that a GitHub release was published; do not run this against a branch containing an unpublished release heading.

`update-dashboard-changelog-tests.mjs` moves the dashboard's two bot changelog tests to the newest release in that snapshot: the id and date in `tests/unit/release/public-api.test.ts`, and the first page of eight bot releases (newest visible, eighth visible, ninth hidden until "Show all") in `tests/browser/changelog.spec.ts`. It fails instead of guessing when either test no longer has the expected shape.

The dashboard serves its reviewed snapshots through its public changelog API. Set the bot's `DASHBOARD_URL` to the dashboard HTTPS origin.

## Automatic dashboard pull request

The workflow runs after each successful Release run on `main`, and by hand from the Actions tab (it always syncs the latest published release). It:

1. Reads the latest published, non-prerelease bot release and checks out the bot at that tag.
2. Picks up an open dashboard pull request from `sync/bot-changelog-<version>` instead of opening another, stops quietly when that branch's pull request is already merged, and fails (without touching it) when that branch exists without a pull request.
3. Runs both scripts against the dashboard's `main`, formats the three files with the dashboard's own Prettier version, and stops quietly when nothing changed. It fails if any other file changed.
4. Runs the dashboard's `scripts/maintenance/check-bot-changelog.mjs` against the published release.
5. Commits as the token's owner, pushes `sync/bot-changelog-<version>`, opens a pull request into `main` titled "Arrakis Control Dashboard — Bot release notes <version>", and labels and assigns it.
6. Waits (up to an hour) until every check on the pull request's head has finished, `CI / Required Checks` among them, then squash-merges it as "Sync bot <version> release notes into the changelog snapshot (#N)", pinned to the checked head commit, and swaps `status: testing` for `status: released`. Before merging it checks again that the pull request is still this branch into `main` and changes only `docs/changelog/bot.md`, the two tests and the translations of the new notes (`docs/changelog/translations/<language>/bot.md`). A failing check, another file, or a timeout fails the run and leaves the pull request open; re-run the dashboard's checks and then this workflow (by hand from the Actions tab) to merge it, or merge it yourself. A pull request someone closed is left alone.

### Translations come first

Since dashboard 2.1.1 (#112) the dashboard takes new release notes only once they are translated into all twelve of its languages (de, es, fr, it, ja, ko, pl, pt-BR, ru, tr, zh-CN, zh-TW). Its `npm test` runs `scripts/maintenance/check-release-translations.mjs`, which needs a `## [<version>]` section in every `docs/changelog/translations/<language>/bot.md` with the same sections, in the same order, with the same number of items as the English notes. Until those files are pushed to the `sync/bot-changelog-<version>` branch the dashboard's CI is red, so step 6 leaves the pull request open. Push the translations, wait for the checks, then re-run this workflow to merge it. The members' Changelog page and the bot's announcements therefore never carry notes that are English-only.

Set the repository variable `DASHBOARD_CHANGELOG_AUTO_MERGE` to `false` (Settings → Secrets and variables → Actions → Variables) to skip step 6 and merge by hand. The merge does not need GitHub's "Allow auto-merge" setting or branch protection; if a dashboard ruleset ever requires reviews, the merge is refused and the pull request stays open.

Dashboards from 2.0.37 read `docs/changelog/bot.md` from their repository's `main` about every five minutes (`BOT_CHANGELOG_LIVE`, on by default), so merged notes reach the changelog API, and the bot's announcements, without a dashboard release. Older dashboards serve them from their next release.

It needs one repository secret in the bot repository, `DASHBOARD_CHANGELOG_TOKEN`: a fine-grained personal access token owned by the maintainer, limited to the dashboard repository, with **Contents: Read and write** and **Pull requests: Read and write**. Without it the workflow fails with a message naming the secret. The same token merges the pull request (merging needs Contents write); it reads the dashboard's public check results through the read access every fine-grained token has to public repositories. The token is only given to the steps that read, push to, open or merge pull requests on the dashboard, and is never written to the checkout's Git configuration.

## Release and publication policy

1. A bot release is published automatically from `main` when `package.json` has a new stable version and a matching, non-empty `CHANGELOG.md` section. Never create the tag by hand.
2. The public notes are reviewed in the bot's release pull request, before they are published. After the GitHub release exists, the Dashboard Changelog Sync workflow opens a dashboard pull request with exactly those notes and merges it once the dashboard's checks pass (or run the scripts above by hand).
3. Once that pull request is merged, the dashboard's changelog API serves the new version within about five minutes (dashboard 2.0.37 and later; older dashboards once they install their next release). The bot posts it on its next announcement check. The bot is the only Discord publisher for both products.
4. Posting is deterministic. The bot always posts every new bot release before any dashboard release, and within each product goes oldest to newest (by date, then version), so the newest release ends up at the bottom of the channel and every run and restart uses the same order. A release whose notes do not fit one Discord message continues in follow-up messages labelled "part 2 of 3" and so on, up to five messages; only past that are the notes shortened, with a link to the full notes. Each release is recorded in PostgreSQL right after its first message is sent, and a recorded or deleted release is never sent again. If a follow-up message fails, the check reports it but does not repost the release. Stale or incomplete API data pauses posting instead of guessing.
5. The bot control center's panel refresh re-renders the first message of each recorded release in place without reposting. Follow-up messages are left as they were sent.
