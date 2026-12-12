# Bot release history export

After a bot release has been published, the **Dashboard Changelog Sync** workflow (`.github/workflows/dashboard-changelog-sync.yml`) opens a dashboard pull request with the new notes. It never merges: a person reviews the public notes in that pull request and merges it.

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
2. Skips the version when an open dashboard pull request from `sync/bot-changelog-<version>` already exists, and fails (without touching it) when that branch exists without a pull request.
3. Runs both scripts against the dashboard's `main`, formats the three files with the dashboard's own Prettier version, and stops quietly when nothing changed. It fails if any other file changed.
4. Runs the dashboard's `scripts/maintenance/check-bot-changelog.mjs` against the published release.
5. Commits as the token's owner, pushes `sync/bot-changelog-<version>`, opens a pull request into `main` titled "Arrakis Control Dashboard — Bot release notes <version>", and labels and assigns it.

It needs one repository secret in the bot repository, `DASHBOARD_CHANGELOG_TOKEN`: a fine-grained personal access token owned by the maintainer, limited to the dashboard repository, with **Contents: Read and write** and **Pull requests: Read and write**. Without it the workflow fails with a message naming the secret. The token is only given to the steps that read, push to or open pull requests on the dashboard, and is never written to the checkout's Git configuration.

## Release and publication policy

1. A bot release is published automatically from `main` when `package.json` has a new stable version and a matching, non-empty `CHANGELOG.md` section. Never create the tag by hand.
2. After the GitHub release exists, the Dashboard Changelog Sync workflow opens a dashboard pull request with the new notes (or run the scripts above by hand). A person reviews the public notes in that pull request and merges it; nothing reaches the dashboard without that review.
3. When the dashboard deploys that change, its changelog API serves the new version. The bot posts it on its next announcement check. The bot is the only Discord publisher for both products.
4. Posting is deterministic. The bot always posts every new bot release before any dashboard release, and within each product goes oldest to newest (by date, then version), so the newest release ends up at the bottom of the channel and every run and restart uses the same order. A release whose notes do not fit one Discord message continues in follow-up messages labelled "part 2 of 3" and so on, up to five messages; only past that are the notes shortened, with a link to the full notes. Each release is recorded in PostgreSQL right after its first message is sent, and a recorded or deleted release is never sent again. If a follow-up message fails, the check reports it but does not repost the release. Stale or incomplete API data pauses posting instead of guessing.
5. The bot control center's panel refresh re-renders the first message of each recorded release in place without reposting. Follow-up messages are left as they were sent.
