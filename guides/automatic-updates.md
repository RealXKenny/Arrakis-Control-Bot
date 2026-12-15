# Automatic updates

## Overview

Pterodactyl servers (and any direct Node.js install that starts the supervisor) can install new bot releases on their own.
`scripts/updater/supervisor.mjs` runs the bot as its only child process and uses
`scripts/updater/updater.mjs` to find, verify, stage, install and, if needed, roll back a release. The dashboard
ships an identical copy under `scripts/deployment/updater/`. Change both copies together: the Updater Sync workflow
(`npm run updater:sync:check`) fails when they drift apart.

The design rule is simple: **only files that a verified release manifest says belong to the application are ever
written, replaced or removed**, plus the generated `node_modules` and `dist` folders. Everything else in
`/home/container` (your `.env`, RabbitMQ certificates and keys, uploads, logs, custom folders, files you added inside
`src/`) is never moved, rewritten, deleted or re-permissioned, wherever it lives.

## What happens during an update

1. **Check.** At startup (`AUTO_UPDATE_ON_STARTUP`), every `AUTO_UPDATE_INTERVAL_MINUTES` (2 by default, with ±10%
   jitter) and right away when a [release webhook](#instant-updates) arrives, the supervisor lists GitHub releases with a
   conditional request. Drafts are ignored; prereleases only on
   `AUTO_UPDATE_CHANNEL=prerelease`; `RELEASE_TAG=vX.Y.Z` holds that exact version. Nothing older than the installed
   version is ever selected.
2. **Download and verify.** The archive, its `.sha256` and, from now on, a `.manifest.json` listing every file's SHA-256 are
   downloaded only from `https://github.com/RealXKenny/Arrakis-Control-Bot/releases/download/<tag>/`. The archive
   must match the checksum, GitHub's own asset digest when present, and the manifest. From 2.0.9 on, every release also
   carries a signed build provenance attestation: the updater (and the Pterodactyl installer) asks GitHub's attestations
   API for the archive's digest and needs a Sigstore bundle that is SLSA provenance for exactly that archive, signed by a
   certificate issued to this repository's `.github/workflows/release.yml` on `main`, logged within the certificate's
   lifetime, with a signature that verifies. Otherwise the release is refused and the running version stays. The
   certificate chain to Sigstore's root and the Rekor inclusion proof are not checked; `gh attestation verify
<archive> --repo RealXKenny/Arrakis-Control-Bot` does the complete check by hand.
3. **Extract safely.** A streaming reader accepts plain files and folders only. Links, devices, absolute paths, `..`
   paths, `.env*` files (other than `.env.example`), `.git`, `.arrakis` and generated folders are refused.
4. **Check configuration.** The new `package.json` declares the settings it needs (`arrakisRelease.requiredEnv`). If one
   is missing from the environment and `.env`, the update stops with the variable's name. Your values are never changed.
5. **Build in staging.** `npm ci`, `npm run build`, `npm prune --omit=dev` and a check that the native `canvas` module
   loads run in `.arrakis/staging/<version>` with a minimal environment: panel secrets never reach dependency scripts.
   `canvas` downloads a prebuilt binary during `npm ci`; if that is not possible in the runtime image, the update stops
   and the current version keeps running.
6. **Plan.** Each file the release ships is compared with what is on disk and with what the previous release installed:
   - unchanged since it was installed: replaced;
   - **changed locally**: conflict;
   - **an unmanaged file already at a path the release now uses**: conflict;
   - reached through a symbolic link: conflict;
   - `package-lock.json` and `npm-shrinkwrap.json`: always replaced, because npm rewrites them by itself;
   - a file the new release no longer ships: removed only if unchanged, otherwise kept and logged.

   Any conflict stops the update **before anything is touched**, and every conflicting path is logged.

7. **Install.** Only now is the bot stopped (`SIGINT`, the same as the panel's stop). Every replaced or removed file
   is backed up to `.arrakis/backups/`, each step is journaled, files keep their existing permissions, new files get the
   release's executable bit only, and the generated folders are swapped by rename.
8. **Health check.** The new version must print its ready line (`Discord shard N is ready.`) and still be
   running after `AUTO_UPDATE_HEALTH_SECONDS`. Then the journal is cleared and only the two newest backups are kept. A
   version that has not printed its ready line after twice that time counts as failed and is rolled back.
9. **Rollback.** If it exits or never becomes ready, the journal is replayed in reverse, the previous version starts again
   and the failed version is never selected automatically again. If the container stops in the middle of an install or
   before the health check passes, the same rollback runs at the next start.

The supervisor never restarts a crashing application in a loop. If the bot exits on its own, the supervisor exits
with the same code and Wings' normal crash handling applies. A failed check, a GitHub outage or a conflict only logs one
line; the current version keeps running.

## Settings

| Variable                                                                   | Default  | Meaning                                                                                  |
| -------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------- |
| `AUTO_UPDATE_ENABLED`                                                      | `true`   | `false` turns every check off                                                            |
| `AUTO_UPDATE_ON_STARTUP`                                                   | `true`   | Check (and install) before the bot starts                                                |
| `AUTO_UPDATE_CHANNEL`                                                      | `stable` | `prerelease` also installs release candidates                                            |
| `RELEASE_TAG`                                                              | `latest` | `vX.Y.Z` pins that version; it is installed if newer and then held                       |
| `AUTO_UPDATE_INTERVAL_MINUTES`                                             | `2`      | 2 to 10080. Without a GitHub token at least 5 (see [rate limits](#github-rate-limits))   |
| `AUTO_UPDATE_WINDOW_UTC`                                                   | empty    | `HH:MM-HH:MM` (may wrap midnight). Background installs wait for it; startup does not     |
| `AUTO_UPDATE_HEALTH_SECONDS`                                               | `120`    | 30 to 900                                                                                |
| `AUTO_UPDATE_GITHUB_TOKEN`                                                 | empty    | Fine-grained token with read-only access (no permissions needed); allows 2-minute checks |
| `AUTO_UPDATE_SIGNAL_URL`                                                   | empty    | The dashboard's `/api/v2/updates/signal`; see [instant updates](#instant-updates)        |
| `AUTO_UPDATE_SIGNAL_SECONDS`                                               | `10`     | 5 to 3600; how often the release signal is read                                          |
| `AUTO_UPDATE_WEBHOOK_PORT`, `UPDATE_WEBHOOK_SECRET`                        | empty    | Take GitHub's release webhook directly; see [instant updates](#instant-updates)          |
| `PTERODACTYL_URL`, `PTERODACTYL_APPLICATION_KEY`, `PTERODACTYL_CLIENT_KEY`, `PTERODACTYL_ADMIN_*` | empty    | Optional [panel integration](#pterodactyl-panel-integration)                             |
| `AUTO_UPDATE_ATTESTATION`                                                  | `check`  | `off` skips the build provenance check (for example without access to api.github.com)    |

A malformed setting never keeps the bot down: updates switch off and the console says which setting to fix.

`AUTO_UPDATE_INTERVAL_HOURS` from older eggs still works while `AUTO_UPDATE_INTERVAL_MINUTES` is not set; importing the
2.0.14 egg replaces it with the minutes setting.

## GitHub rate limits

Without a token GitHub allows 60 API requests an hour **per IP address**, shared by the bot and the dashboard when they
run on the same machine, and every check counts. The supervisor therefore never checks more often than every 5 minutes
without a token, and says so once in the console. With `AUTO_UPDATE_GITHUB_TOKEN` (a fine-grained token with no
permissions is enough for public repositories) the limit is 5,000 an hour and an unchanged answer (`304 Not Modified`,
which the supervisor asks for with an ETag) does not count at all, so a check every 2 minutes is free. If GitHub still
answers with a rate-limit error, the supervisor waits until GitHub's reset time instead of asking again.

## Files the updater keeps

`.arrakis/` (owner-only permissions) holds `installed.json` (the hash of every installed file), `state.json` (release
cache, versions that failed, last check), the lock, the journal, staging, downloads and backups. Do not edit it; deleting
it is safe while no update runs (the next update rebuilds the install record from the installed release).

## Database migrations

Updates never touch PostgreSQL directly, but a new bot version applies its pending migrations when it starts, and an
older bot refuses to start against a newer schema ("The database schema is at version N, but this bot only knows up to
M"). So if a release that contains a migration fails its health check, the automatic rollback restores the old files but
the old bot then stops with that message instead of running on a schema it does not understand. Recover by restoring the
database backup and restarting, or by fixing the problem and installing the newer release again. Releases list migrations
under **Upgrade Notes**: take a database backup before they install, or set `AUTO_UPDATE_WINDOW_UTC` to a time you are
around.

## Instant updates

The scheduled check is the fallback. With a release webhook, both apps install a new release within seconds of it being
published:

1. Pick a random secret of at least 32 characters and set it as `UPDATE_WEBHOOK_SECRET` on the **dashboard** server.
2. In each repository (the bot and the dashboard) open _Settings → Webhooks → Add webhook_ and set the payload URL to
   `https://<your dashboard>/api/v2/updates/github`, the content type to `application/json`, the same secret, and
   _Let me select individual events_ → **Releases** only.
3. On the **bot** server set `AUTO_UPDATE_SIGNAL_URL` to `https://<your dashboard>/api/v2/updates/signal`. The dashboard
   listens on its own endpoint without any setting.

GitHub signs every delivery; the dashboard rejects any delivery without a valid HMAC-SHA256 signature and records only
which version of which app was published. That record is a hint to check now, not an instruction: the updater still
picks the release from GitHub's own list and verifies the checksum, digest and manifest as always, so a forged or replayed
signal can at most cause an early check. The maintenance window (`AUTO_UPDATE_WINDOW_UTC`), the version pin, the channel
and the health check apply exactly as they do to scheduled checks, and the scheduled check stays as the fallback when the
dashboard is unreachable. `AUTO_UPDATE_SIGNAL_SECONDS` (default 10, 5 to 3600) sets how often the signal is read.

**Webhook straight to the bot.** The bot has no web server of its own, but its supervisor can take the webhook itself:
give the bot server a second allocation (port) in the panel, set `AUTO_UPDATE_WEBHOOK_PORT` to it and
`UPDATE_WEBHOOK_SECRET` to the webhook secret, and in the **bot** repository point the webhook at
`http://<bot server address>:<port>/`. Only signed `release` deliveries for the bot's own repository start a check;
everything else is ignored. This works without the dashboard; both ways can be on at the same time.

## Pterodactyl panel integration

An update can need panel changes too: a new Docker image (the bot uses `ghcr.io/ptero-eggs/yolks:nodejs_24`), a new startup command, or new,
changed or removed egg variables. With an application (admin) API key the supervisor keeps the **egg itself**, the
server's startup command and its Docker image in line with every release:

1. In the panel open _Admin → Application API_ and create a key with **Servers: Read & Write**, plus **Nests: Read** and
   **Eggs: Read** (Pterodactyl; 2.0 has no nests) or **Eggs: Read & Write** (Pelican). Everything else can stay _None_.
   Set it as `PTERODACTYL_APPLICATION_KEY` and the panel address as `PTERODACTYL_URL` (https, or http on a private
   network).
2. Pterodactyl only (1.x, or 2.0 without the key of step 4): its Application API cannot write eggs, so give the
   supervisor a panel **administrator** sign-in:
   `PTERODACTYL_ADMIN_USER` (user name or email) and `PTERODACTYL_ADMIN_PASSWORD`. If that account uses two-factor
   authentication, also set `PTERODACTYL_ADMIN_TOTP_SECRET` to its authenticator secret (the base32 text shown under the
   QR code when 2FA was turned on; re-enable 2FA to see a new one). The panel's reCAPTCHA must be off
   (_Admin → Settings → Advanced_), because a script cannot solve it.
3. Optional: under _Account → API Credentials_ of an account that can restart the server, create a client key and set
   it as `PTERODACTYL_CLIENT_KEY`.
4. Pterodactyl 2.0: it has no nests and its Application API cannot write eggs; eggs are updated through its Admin API,
   which takes only the client key of a **root administrator**. Create the key of step 3 on a root administrator's
   account and the supervisor uses it for both. Without such a key the administrator sign-in of step 2 works too.

At every start and after every successful update the supervisor reads this server and its egg from the panel and
compares them with the egg inside the installed (verified) release, with the release number added to its description:

- **Egg.** When anything differs (variables added, changed or removed, their names, descriptions, defaults, rules or
  visibility, the install script, Docker images, startup or stop command), the egg is updated. On Pelican that is one
  `POST /api/application/eggs/import` under the egg's own UUID. On Pterodactyl 2.0 it is
  `POST /api/admin/eggs/{id}/import` with the root administrator's client key, or the same request with the signed-in
  administrator session. On Pterodactyl 1.x the supervisor signs in to the admin area, uses _Nests → the egg → Update
  Egg_ with the release egg, signs out, and checks the result through the API. The supervisor tells Pelican and
  Pterodactyl 2.0 apart by their answers, so nothing has to be configured for that. Either
  way the egg keeps its ID and every server keeps the values already set; new variables start at their defaults. Only
  an egg that is recognisably this bot's (same name or author) is ever changed: a server on another egg is left
  alone with one log line. A failed admin sign-in is logged with its real cause and tried again after 6 hours or with
  the next release, never in a loop: a wrong user or password, a refused 2FA code, a refused session (419), rate
  limiting, or a server error of the panel itself (5xx), which says nothing about the password. When the sign-in page
  shows reCAPTCHA is on, the updater stops before sending the password; Pterodactyl 1.x answers a sign-in without a
  reCAPTCHA answer with a 500 rather than a refusal. Without a way to write the egg the release egg is written to
  `.arrakis/pterodactyl-egg.json` and the differences are named once per release, so you can import it by hand.
  `PTERODACTYL_EGG_SYNC=false` leaves the egg alone.
- **Startup and image.** If the server's Docker image is not one the egg offers, or its startup command differs, they
  are updated through `PATCH /api/application/servers/{id}/startup`, sending every variable value back exactly as the
  panel holds it, so no setting changes. With the client key the server then restarts once so the new image or command
  takes effect; it asks for that restart at most once per release, so a panel that keeps the old values cannot cause a
  restart loop. Without the client key the console asks you to restart once.

`PTERODACTYL_SYNC=false` turns the whole integration off. The keys and the admin sign-in are only for the supervisor: it
removes them from the environment before it starts the bot. Every egg variable, these included, is viewable and
editable in the server's Startup tab, so anyone with Startup access to this server can read them: an application key
and an administrator password can manage the whole panel, so use them only on servers nobody else can open. A panel that
cannot be reached only produces a log line; the bot keeps running.

## Migrating an existing server

Servers installed before automatic updates (2.0.0) have no updater, start the application directly and ignore the new
variables. Moving one over is a one-time change:

1. Back up PostgreSQL and download a copy of `/home/container` (at least `.env` and any certificates).
2. Import the new egg from the latest release over the old one (_Admin → Nests → Import Egg_, choosing the existing egg to
   update it).
3. Reinstall the server (_Settings → Reinstall Server_). On a 2.0.0 install the installer verifies the newest release and
   adds only its updater files and `.arrakis/bootstrap.json`, which holds the release settings an old `package.json`
   lacks. No existing file is changed, so `.env`, certificates and your own files stay as they are.
4. Set the startup command under _Admin → Servers → (server) → Startup_ to
   `cd /home/container && exec node scripts/updater/supervisor.mjs`. Importing an egg does not change the startup command of a server
   that already exists.
5. Add the new variables if the panel did not (defaults above), and set `AUTO_UPDATE_ENABLED=false` first if you want to
   watch the first update by hand.
6. Restart. The first check reads the installed release's own checksummed archive to learn which files it manages, so
   files you changed are detected as conflicts rather than overwritten, and then installs the newest release. If your
   installed version has no checksummed archive (very old releases), the check stops and says so; install a current
   release once by hand.

**Reinstall** from the panel never overwrites an existing installation: once the updater is in place, the installer sees
it and exits without changing anything. To start completely fresh, back up your files, empty the server's files, then
reinstall.

## Resolving a conflict

The console lists each path, for example `Conflict: src/index.ts (modified locally since it was installed)`.

- To keep your change: leave it; the bot keeps running the current version, and the update is retried later.
- To accept the release: move your file somewhere outside the managed paths (or restore it from the release archive),
  then restart.
- An unmanaged file at a new path: rename or move it; the release needs that path.
- `Conflict: package-lock.json` on 2.0.2 or older: npm rewrote the lockfile, which is not your change. Delete
  `package-lock.json` in the File Manager and restart; 2.0.3 and later replace it automatically.

## Manual rollback

Set `AUTO_UPDATE_ENABLED=false`, then follow [operations](operations.md): automatic updates never downgrade, because
older code may not understand a newer database schema.

## Not verified

The updater is covered by automated tests (custom files in nested folders and paths with spaces, permissions and
certificates preserved, conflicts, corrupted and hostile archives, checksum and manifest mismatches, symbolic links,
missing configuration, build failures, GitHub outages, locking, rollback and interrupted-install recovery, signal
forwarding). It has **not** yet been run on a live Pterodactyl panel with Wings; try it on a throwaway server first.
