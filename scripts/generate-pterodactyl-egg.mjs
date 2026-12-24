import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { provenanceVerifierSource } from "./updater/updater.mjs";

// The installer checks build provenance with the same code as the updater, shipped base64-encoded so no shell or
// template escaping can change it.
const releaseConfig = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).arrakisRelease;
const provenanceVerifier = Buffer.from(
  provenanceVerifierSource({ repository: releaseConfig.repository, ...releaseConfig.provenance }),
).toString("base64");

const installationScript = `#!/bin/bash
set -euo pipefail

# Reinstalling over an existing installation must never overwrite, reset or re-permission the operator's files
# (.env, certificates, custom folders). Existing installs are updated by the automatic updater at startup, which checks
# every file for local changes first. To start over, empty the server's files deliberately first.
updater_dir='scripts/updater'
bootstrap=false
if [ -e /mnt/server/package.json ]; then
  if [ -e "/mnt/server/$updater_dir/supervisor.mjs" ]; then
    echo "An existing installation was found in /home/container. Nothing was changed: the automatic updater installs new releases at startup without touching custom files."
    exit 0
  fi
  # An install from before automatic updates (2.0.0) has no updater to move it forward. Add only the updater files and
  # its settings; every existing file stays as it is, and the updater upgrades the rest at the next start.
  bootstrap=true
  echo "An installation from before automatic updates was found. Adding the automatic updater only; no existing file is changed."
fi

apt-get update
apt-get install --yes --no-install-recommends ca-certificates curl jq tar coreutils findutils python3 make g++ pkg-config libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev
rm -rf /var/lib/apt/lists/*

work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
release_file="$work_dir/release.json"
archive_file="$work_dir/source.tar.gz"
api='https://api.github.com/repos/RealXKenny/Arrakis-Control-Bot/releases'

# RELEASE_TAG pins an exact version (for example v2.1.0). Empty or "latest" installs the newest release.
tag="\${RELEASE_TAG:-latest}"
# Matched as one whole string: a multi-line value cannot slip a valid first line past a line-based grep.
tag_pattern='^v(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$'
if [ "$tag" = "latest" ] || [ -z "$tag" ]; then
  release_url="$api/latest"
elif [[ "$tag" =~ $tag_pattern ]]; then
  release_url="$api/tags/$tag"
else
  echo "RELEASE_TAG must be latest or a version such as v2.1.0." >&2
  exit 1
fi

curl --fail --silent --show-error --location --retry 3 --header 'Accept: application/vnd.github+json' --header 'X-GitHub-Api-Version: 2022-11-28' "$release_url" --output "$release_file"

# Releases publish a source archive and its SHA-256 as assets. The archive is verified before anything in it runs.
release_tag=$(jq --exit-status --raw-output 'select(.draft == false and .prerelease == false) | .tag_name' "$release_file")
[[ "$release_tag" =~ $tag_pattern ]] || { echo "Invalid release tag." >&2; exit 1; }
if [ "$tag" != "latest" ] && [ -n "$tag" ] && [ "$tag" != "$release_tag" ]; then
  echo "Release tag did not match the requested version." >&2
  exit 1
fi
version="\${release_tag#v}"
asset_name="arrakis-control-bot-$version.tar.gz"
asset_count=$(jq --raw-output --arg name "$asset_name" '[.assets[]? | select(.name == $name)] | length' "$release_file")
sum_count=$(jq --raw-output --arg name "$asset_name.sha256" '[.assets[]? | select(.name == $name)] | length' "$release_file")
if [ "$asset_count" -gt 1 ] || [ "$sum_count" -gt 1 ]; then
  echo "The release contains duplicate archive assets." >&2
  exit 1
fi
asset_url=$(jq --raw-output --arg name "$asset_name" '[.assets[]? | select(.name == $name) | .browser_download_url] | if length == 1 then .[0] else empty end' "$release_file")
sum_url=$(jq --raw-output --arg name "$asset_name.sha256" '[.assets[]? | select(.name == $name) | .browser_download_url] | if length == 1 then .[0] else empty end' "$release_file")

if [ -n "$asset_url" ] && [ -n "$sum_url" ]; then
  [ "$asset_url" = "https://github.com/RealXKenny/Arrakis-Control-Bot/releases/download/$release_tag/$asset_name" ] || exit 1
  [ "$sum_url" = "$asset_url.sha256" ] || exit 1
  curl --fail --silent --show-error --location --retry 3 "$asset_url" --output "$archive_file"
  curl --fail --silent --show-error --location --retry 3 "$sum_url" --output "$work_dir/source.sha256"
  expected=$(awk '{print $1}' "$work_dir/source.sha256" | head -n 1)
  printf '%s' "$expected" | grep -Eq '^[0-9a-f]{64}$'
  echo "$expected  $archive_file" | sha256sum --check --status
  echo "Source archive checksum verified."
  if [ "\${AUTO_UPDATE_ATTESTATION:-check}" != "off" ]; then
    # Signed build provenance: the archive must come from this repository's release workflow on main.
    printf '%s' '${provenanceVerifier}' | base64 --decode > "$work_dir/verify-provenance.mjs"
    node "$work_dir/verify-provenance.mjs" "$expected" "$version"
  fi
elif [ -z "$asset_url" ] && [ -z "$sum_url" ] && [ "\${ALLOW_UNVERIFIED_RELEASE:-false}" = "true" ]; then
  # Releases created before checksums were published install only when the operator explicitly accepts that.
  echo "WARNING: ALLOW_UNVERIFIED_RELEASE is true; installing the unverified GitHub source tarball." >&2
  download_url=$(jq --exit-status --raw-output '.tarball_url // empty' "$release_file")
  [ "$download_url" = "https://api.github.com/repos/RealXKenny/Arrakis-Control-Bot/tarball/$release_tag" ] || exit 1
  curl --fail --silent --show-error --location --retry 3 "$download_url" --output "$archive_file"
else
  # Fail closed: a release without a complete archive and checksum pair is not installed.
  echo "This release has no complete published checksum, so it cannot be verified. Install a newer release, or set ALLOW_UNVERIFIED_RELEASE=true to accept an unverified older one." >&2
  exit 1
fi

# Inspect the archive before anything is written: plain files and directories only (the project tracks no links),
# and no absolute or parent-directory paths. Here-strings avoid pipelines, so pipefail cannot hide a match.
member_types=$(tar -tvzf "$archive_file" | cut -c1)
member_names=$(tar -tzf "$archive_file")
if grep -Eq '^[^-d]' <<< "$member_types"; then
  echo "The release archive contains links or special files, which a release never needs; refusing to extract it." >&2
  exit 1
fi
if grep -Eq '(^/|(^|/)\\.\\.(/|$))' <<< "$member_names"; then
  echo "The release archive contains absolute or parent-directory paths; refusing to extract it." >&2
  exit 1
fi

if [ "$bootstrap" = true ]; then
  release_dir="$work_dir/release"
  mkdir -p "$release_dir"
  tar -xzf "$archive_file" --strip-components=1 --no-same-owner --no-same-permissions -C "$release_dir"
  if ! jq --exit-status '.arrakisRelease | objects' "$release_dir/package.json" > "$work_dir/release-config.json" || [ ! -f "$release_dir/$updater_dir/supervisor.mjs" ]; then
    echo "This release does not include the automatic updater, so it cannot be added. Nothing was changed." >&2
    exit 1
  fi
  # Nothing is written through a symbolic link: each target must resolve to itself inside the install directory.
  for dir in "$updater_dir" .arrakis; do
    if [ "$(readlink -m "/mnt/server/$dir")" != "$(readlink -m /mnt/server)/$dir" ]; then
      echo "/home/container/$dir leads through a symbolic link; refusing to add the updater. Nothing was changed." >&2
      exit 1
    fi
  done
  mkdir -p "/mnt/server/$updater_dir" /mnt/server/.arrakis
  chown 1000:1000 "/mnt/server/$updater_dir" /mnt/server/.arrakis
  added='{}'
  for source in "$release_dir/$updater_dir"/*; do
    [ -f "$source" ] || continue
    name="$updater_dir/$(basename "$source")"
    # Never replace a file that is already there.
    if [ -e "/mnt/server/$name" ] || [ -L "/mnt/server/$name" ]; then continue; fi
    cp "$source" "/mnt/server/$name"
    chown 1000:1000 "/mnt/server/$name"
    added=$(jq --arg name "$name" --arg hash "$(sha256sum "/mnt/server/$name" | awk '{print $1}')" '. + {($name): $hash}' <<< "$added")
  done
  if [ ! -e /mnt/server/.arrakis/bootstrap.json ] && [ ! -L /mnt/server/.arrakis/bootstrap.json ]; then
    jq --null-input --slurpfile release "$work_dir/release-config.json" --argjson files "$added" '{release: $release[0], files: $files}' > /mnt/server/.arrakis/bootstrap.json
    chown 1000:1000 /mnt/server/.arrakis/bootstrap.json
  fi
  echo "Automatic updater added. Set the startup command to: cd /home/container && exec node $updater_dir/supervisor.mjs (Admin > Servers > Startup), then start the server. It installs the newest release at startup and keeps .env, certificates and your own files."
  exit 0
fi

mkdir -p /mnt/server
# Refuse existing symbolic links that could redirect extraction outside the install directory.
bad_link=$(find /mnt/server -type l -exec sh -c 'for link; do target=$(readlink -f "$link"); case "$target" in /mnt/server|/mnt/server/*) ;; *) echo "$link" ;; esac; done' sh {} + | head -n 1)
if [ -n "$bad_link" ]; then
  echo "The installation directory contains a symbolic link that points outside it." >&2
  exit 1
fi
tar -xzf "$archive_file" --strip-components=1 --no-same-owner --no-same-permissions -C /mnt/server
cd /mnt/server
# Canvas requires its native install step; run package scripts only as the unprivileged node user.
chown -R 1000:1000 /mnt/server
su -s /bin/bash node -c 'cd /mnt/server && npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev --no-audit --no-fund && node -e "require(process.argv[1])" canvas'

# With the AI chatbot on, fetch its model now so the first start doesn't have to. A failure here is not fatal: the bot
# downloads it at startup instead.
if [ -f scripts/download-model.mjs ]; then
  su -s /bin/bash node -c 'cd /mnt/server && node scripts/download-model.mjs' || echo "The AI model was not downloaded; the bot fetches it when it starts." >&2
fi
`;

/** Validation for settings with a fixed shape; everything else stays a free string validated by the bot at startup. */
const RULES = {
  CONSOLE_TIMEOUT_MS: "required|integer|min:1000|max:120000",
  AUTO_UPDATE_ENABLED: "required|string|in:true,false",
  AUTO_UPDATE_ON_STARTUP: "required|string|in:true,false",
  AUTO_UPDATE_CHANNEL: "required|string|in:stable,prerelease",
  AUTO_UPDATE_INTERVAL_MINUTES: "required|integer|min:2|max:10080",
  AUTO_UPDATE_WINDOW_UTC: "nullable|string|regex:/^(?!2[4-9])[0-2][0-9]:[0-5][0-9]-(?!2[4-9])[0-2][0-9]:[0-5][0-9]$/",
  AUTO_UPDATE_HEALTH_SECONDS: "required|integer|min:30|max:900",
  AUTO_UPDATE_GITHUB_TOKEN: "nullable|string|max:255",
  SUGGESTIONS_GITHUB_TOKEN: "nullable|string|max:255",
  ICE_BUYBACK_PRICE: "nullable|string|max:10",
  GAME_DATABASE_URL: "nullable|string|max:512",
  LOG_COLOR: "required|string|in:auto,always,never",
  AUTO_UPDATE_SIGNAL_URL: "nullable|string|max:512|regex:/^https:\\/\\//",
  DONATION_URL: "nullable|string|max:512|regex:/^https:\\/\\//",
  AUTO_UPDATE_SIGNAL_SECONDS: "required|integer|min:5|max:3600",
  AUTO_UPDATE_WEBHOOK_PORT: "nullable|integer|min:1|max:65535",
  UPDATE_WEBHOOK_SECRET: "nullable|string|min:32|max:256",
  PTERODACTYL_URL: "nullable|string|max:255|regex:/^https?:\\/\\//",
  PTERODACTYL_APPLICATION_KEY: "nullable|string|max:128",
  PTERODACTYL_CLIENT_KEY: "nullable|string|max:128",
  PTERODACTYL_SYNC: "required|string|in:true,false",
  PTERODACTYL_EGG_SYNC: "required|string|in:true,false",
  PTERODACTYL_ADMIN_USER: "nullable|string|max:191",
  PTERODACTYL_ADMIN_PASSWORD: "nullable|string|max:255",
  PTERODACTYL_ADMIN_TOTP_SECRET: "nullable|string|max:128",
  AUTO_UPDATE_ATTESTATION: "required|string|in:check,off",
  // Switches whose parser takes only true or false: the panel shows a switch.
  SUGGESTIONS_AUTO_TAG: "nullable|string|in:true,false",
  SUGGESTIONS_STATUS_PANEL: "nullable|string|in:true,false",
  SUGGESTIONS_NOTIFY_AUTHOR: "nullable|string|in:true,false",
  SUGGESTIONS_CREATE_TAGS: "nullable|string|in:true,false",
  SUGGESTIONS_CATCHUP: "nullable|string|in:true,false",
  SUGGESTIONS_LOCK_ADDED: "nullable|string|in:true,false",
  SUGGESTIONS_AUTOPILOT: "nullable|string|in:true,false",
  CHATBOT_ENABLED: "nullable|string|in:true,false",
  CHATBOT_LEARN: "nullable|string|in:true,false",
  CHATBOT_AUTO_REPLY: "nullable|string|in:true,false",
  CHATBOT_WEB: "nullable|string|in:true,false",
  CHATBOT_WEB_AUTO: "nullable|string|in:true,false",
  CHATBOT_FEEDBACK: "nullable|string|in:true,false",
  // Switches whose parser also takes 1/0, yes/no and on/off; every spelling the bot accepts stays valid.
  DATABASE_SSL: "nullable|string|in:true,false,1,0,yes,no,on,off",
  DATABASE_SSL_VERIFY: "nullable|string|in:true,false,1,0,yes,no,on,off",
  VOICE_PANEL_PUBLIC: "nullable|string|in:true,false,1,0,yes,no,on,off",
  DISCORD_PRESENCE_INTENT: "nullable|string|in:true,false,1,0,yes,no,on,off",
  BAN_SECOND_APPROVAL: "nullable|string|in:true,false",
  LINK_REMINDER: "nullable|string|in:true,false",
  HONEYPOT_DM: "nullable|string|in:true,false,1,0,yes,no,on,off",
  HONEYPOT_TIMEOUT_FIRST: "nullable|string|in:true,false,1,0,yes,no,on,off",
  HONEYPOT_FORWARD_MESSAGE: "nullable|string|in:true,false,1,0,yes,no,on,off",
  BOT_TRANSLATIONS: "nullable|string|in:true,false,1,0,yes,no,on,off",
  CHATBOT_AI: "nullable|string|in:true,false,1,0,yes,no,on,off",
  TICKET_ASSISTANT: "nullable|string|in:true,false,1,0,yes,no,on,off",
  // Whole numbers with the same bounds the bot enforces at startup. Empty keeps the bot's default.
  DATABASE_POOL_MAX: "nullable|integer|min:1",
  DATABASE_BACKGROUND_POOL_MAX: "nullable|integer|min:1",
  DATABASE_STATEMENT_TIMEOUT_MS: "nullable|integer|min:1",
  MESSAGE_ARCHIVE_RETENTION_DAYS: "nullable|integer|min:0|max:3650",
  RUNTIME_METRICS_INTERVAL_SECONDS: "nullable|integer|min:0|max:3600",
  STAFF_APPLICATION_COOLDOWN_DAYS: "nullable|integer|min:0|max:365",
  RATE_LIMIT_MAX_ENTRIES: "nullable|integer|min:1",
  GAME_CHAT_AI_COOLDOWN_SECONDS: "nullable|integer|min:0|max:3600",
  GAME_CHAT_AI_PER_MAP_PER_MINUTE: "nullable|integer|min:1|max:60",
  GAME_CHAT_AI_MAX_LENGTH: "nullable|integer|min:80|max:2000",
  MUSIC_VOLUME: "nullable|integer|min:0|max:100",
  MUSIC_MAX_QUEUE: "nullable|integer|min:1|max:500",
  HONEYPOT_TIMEOUT_MINUTES: "nullable|integer|min:1|max:40320",
  HONEYPOT_DELETE_MINUTES: "nullable|integer|min:0|max:10080",
  HONEYPOT_RENAME_HOURS: "nullable|integer|min:0|max:168",
  SUGGESTIONS_AUTO_SUMMARY_MESSAGES: "nullable|integer|min:0|max:1000",
  SUGGESTIONS_BACKFILL_LIMIT: "nullable|integer|min:0|max:5000",
  SUGGESTIONS_GITHUB_INTERVAL_MINUTES: "nullable|integer|min:5|max:1440",
  CHATBOT_COOLDOWN_SECONDS: "nullable|integer|min:0|max:600",
  CHATBOT_LEARN_LIMIT: "nullable|integer|min:100|max:50000",
  CHATBOT_AUTO_DELAY_SECONDS: "nullable|integer|min:0|max:300",
  CHATBOT_AUTO_COOLDOWN_SECONDS: "nullable|integer|min:0|max:3600",
  CHATBOT_WEB_PER_MINUTE: "nullable|integer|min:1|max:120",
  CHATBOT_AI_CONTEXT: "nullable|integer|min:1024|max:32768",
  CHATBOT_AI_MAX_TOKENS: "nullable|integer|min:32|max:1024",
  CHATBOT_AI_TIMEOUT_SECONDS: "nullable|integer|min:5|max:600",
  TICKET_ASSISTANT_MAX_REPLIES: "nullable|integer|min:1|max:20",
  AUTOMOD_MENTION_LIMIT: "nullable|integer|min:1|max:50",
  GUIDE_SCOUT_HOURS: "nullable|integer|min:1|max:168",
  GUIDE_SCOUT_POSTS_PER_RUN: "nullable|integer|min:1|max:20",
  LEADERBOARD_REFRESH_MINUTES: "nullable|integer|min:1|max:60",
  HEALTH_ALERT_CPU_PERCENT: "nullable|integer|min:1|max:100",
  HEALTH_ALERT_MEMORY_PERCENT: "nullable|integer|min:1|max:100",
  HEALTH_ALERT_DISK_PERCENT: "nullable|integer|min:1|max:100",
  HEALTH_ALERT_BACKUP_HOURS: "nullable|integer|min:0|max:720",
  HEALTH_ALERT_DOWN_MINUTES: "nullable|integer|min:0|max:120",
  HEALTH_ALERT_LOAD_MINUTES: "nullable|integer|min:0|max:240",
  HEALTH_ALERT_REBOOT_QUIET_MINUTES: "nullable|integer|min:0|max:120",
  HEALTH_ALERT_REPLY_P95_MS: "nullable|integer|min:0|max:900000",
  HEALTH_ALERT_BOT_MEMORY_MB: "nullable|integer|min:0|max:1048576",
  PRESENCE_ALERT_OFFLINE_MINUTES: "nullable|integer|min:0|max:60",
  PRESENCE_ALERT_BACK_ONLINE: "nullable|string|in:true,false,1,0,yes,no,on,off",
  // Positive numbers (decimals allowed) that the bot reads without a fallback for an empty value.
  VERSION_ANNOUNCEMENT_INTERVAL_MINUTES: "required|numeric|gt:0",
  INTERACTION_COOLDOWN_MS: "required|numeric|gt:0",
};

const root = path.resolve(import.meta.dirname, "..");
const template = fs.readFileSync(path.join(root, ".env.example"), "utf8");
/**
 * The comment written directly above a setting in .env.example, used as its panel description when there is no
 * hand-written one. A comment counts only when it belongs to that one setting: it names the setting, or the setting
 * is the only line it introduces (a comment over a group of settings describes the group, not its first member).
 */
function commentDescriptions(text) {
  const lines = text.split("\n");
  const found = {};
  lines.forEach((line, index) => {
    const key = /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1];
    if (!key) return;
    const block = [];
    for (let at = index - 1; at >= 0 && lines[at].startsWith("#") && !/^# [│╭╰]/.test(lines[at]); at -= 1) block.unshift(lines[at].slice(1).trim());
    const comment = block.join(" ").trim();
    const alone = !/^[A-Z][A-Z0-9_]*=/.test(lines[index + 1] ?? "");
    if (comment && (alone || comment.includes(key))) found[key] = comment;
  });
  return found;
}

const comments = commentDescriptions(template);
const variables = [...template.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map(([, key, rawDefault]) => {
  const required = ["TOKEN", "CONSOLE_URL", "CONSOLE_API_KEY"].includes(key);
  const placeholder = rawDefault.startsWith("replace_with_") || rawDefault.startsWith("https://your-") || rawDefault.includes("replace_with_database_password");
  const defaultValue = placeholder ? "" : rawDefault;
  const labels = {
    TOKEN: "Discord Bot Token",
    DASHBOARD_URL: "Dashboard HTTPS Origin",
    DASHBOARD_API_TOKEN: "Dashboard API Token",
    CLIENT_ID: "Discord Application ID",
    GUILD_ID: "Discord Server ID",
    CONSOLE_URL: "Dune Console URL",
    CONSOLE_API_KEY: "Dune Console API Key",
    DATABASE_URL: "PostgreSQL URL",
    ICE_BUYBACK_PRICE: "Ice Buyback Price",
    GAME_DATABASE_URL: "Game Database URL",
    RABBITMQ_URL: "RabbitMQ URL",
    RABBITMQ_CA_FILE: "RabbitMQ CA File",
    LAVALINK_URL: "Lavalink URL",
    LAVALINK_PASSWORD: "Lavalink Password",
    DONATION_URL: "Donation Page URL",
  };
  const details = {
    TOKEN: "Required. Discord bot token. Treat as a secret.",
    DASHBOARD_URL: "HTTPS dashboard origin for Bot/Dashboard release announcements.",
    DASHBOARD_API_TOKEN: "The dashboard's BOT_API_TOKEN. Turns on Discord reminders for guild operations, polls and community events.",
    CONSOLE_URL: "Required HTTPS base URL for the Dune Console.",
    CONSOLE_API_KEY: "Required scoped Dune Console API key. Treat as a secret.",
    TWITCH_CLIENT_SECRET: "Secret of your Twitch developer app, used with TWITCH_CLIENT_ID. Treat as a secret.",
    DATABASE_URL: "Optional PostgreSQL connection URL. Required for tickets, leveling, music state, and other persistent features.",
    RABBITMQ_CA_FILE: "Absolute path to a public CA PEM uploaded under /home/container. For example, /home/container/rabbitmq-ca.pem.",
    GAME_DATABASE_URL: "The game server's PostgreSQL connection URL, used only by the ice buyback, which writes to it. Treat as a secret.",
    RABBITMQ_URL: "Optional AMQP(S) URL with encoded credentials. Treat as a secret.",
    CHAT_BRIDGE_ROUTES: "JSON array of {guildId, channelId, map} routes; required when RabbitMQ chat is enabled.",
    CHAT_BRIDGE_PROXIMITY: "on to relay proximity (nearby) game chat to Discord with a Proximity label. Off by default; receive-only.",
    CHAT_BRIDGE_PROXIMITY_ROUTES: "Optional JSON array of {guildId, channelId, map?} for proximity chat. Empty posts it in each map's bridge channel.",
    STORM_ALERT_ROLE_ID: "Optional role to ping before each Coriolis storm; adds a Storm alerts button to the storm panel. Empty turns alerts off.",
    STORM_ALERT_MINUTES: "Minutes before a storm to ping STORM_ALERT_ROLE_ID (5-720), or up to 3 separated by commas such as 60,10. Empty uses 60.",
    AUTOMOD_RULES: "off (default) leaves Discord AutoMod alone; on creates and updates the bot's AutoMod rules at startup (slurs, spam, mention spam, invites, blocked words); remove deletes the rules the bot made. Needs Manage Server.",
    AUTOMOD_ALERT_CHANNEL_ID: "Optional channel that gets Discord's AutoMod alert for every blocked message. Empty sends no alerts.",
    AUTOMOD_BLOCKED_WORDS: "Optional comma-separated words or phrases AutoMod blocks (* is a wildcard). Empty adds no word rule.",
    AUTOMOD_BLOCK_INVITES: "on (default) blocks invite links to other Discord servers; links to this server stay allowed. off allows them.",
    AUTOMOD_INVITE_ALLOW: "Optional comma-separated invite codes that may always be posted, such as a partner server's.",
    AUTOMOD_MENTION_LIMIT: "Most unique mentions in one message before AutoMod blocks it (1-50). Empty uses 6.",
    AUTOMOD_EXEMPT_ROLE_IDS: "Optional comma-separated role IDs the AutoMod rules ignore (up to 20). Empty uses the staff roles.",
    REBOOT_ALERT_ROLE_ID: "Optional role to ping before each daily server reboot; the ping has a Reboot alerts button to opt in or out. Empty turns reboot alerts off.",
    REBOOT_ALERT_CHANNEL_ID: "Optional channel for the reboot pings. Empty uses STORM_CHANNEL_ID.",
    REBOOT_ALERT_MINUTES: "Minutes before a reboot to ping REBOOT_ALERT_ROLE_ID (1-720), or up to 3 separated by commas such as 30,5. Empty uses 30,5.",
    REBOOT_SCHEDULE: "Daily server reboot time as HH:MM and a time zone name, such as 04:00 America/New_York (the default). Daylight saving is followed.",
    REBOOT_WIPE_DAY: "Weekday whose reboot also wipes the Deep Desert, such as tue (the default); its ping says so. off for none.",
    HEALTH_ALERT_CHANNEL_ID: "Optional staff channel for server health alerts (server not ready, service down, high CPU or memory, disk almost full, overdue backups) and their recovery. Empty turns them off.",
    HEALTH_ALERT_ROLE_ID: "Optional role pinged with each health alert. Empty posts without a ping.",
    HEALTH_ALERT_CPU_PERCENT: "CPU percent that triggers a health alert (1-100). Empty uses 90.",
    HEALTH_ALERT_MEMORY_PERCENT: "Memory percent that triggers a health alert (1-100). Empty uses 90.",
    HEALTH_ALERT_DISK_PERCENT: "Disk percent that triggers a health alert (1-100). Empty uses 90.",
    HEALTH_ALERT_BACKUP_HOURS: "Alert when the newest backup is older than this many hours (0-720, 0 off). Empty uses 26.",
    HEALTH_ALERT_DOWN_MINUTES: "Minutes the server, a service or the Console must stay down before the alert (0-120). Empty uses 4.",
    HEALTH_ALERT_LOAD_MINUTES: "Minutes CPU or memory must stay high before the alert (0-240). Empty uses 10.",
    HEALTH_ALERT_IGNORE_SERVICES: "Comma-separated service names never reported as down, such as one-shot setup containers.",
    HEALTH_ALERT_REBOOT_QUIET_MINUTES: "No health checks from the daily reboot until this many minutes after it (0-120). Empty uses 20.",
    HEALTH_ALERT_REPLY_P95_MS: "Alert when 95% of the last hour's commands take longer than this many milliseconds (0 off). Empty uses 5000.",
    HEALTH_ALERT_BOT_MEMORY_MB: "Alert when the bot uses more than this many MB of memory. Empty is off.",
    STORM_COUNTDOWN_CHANNEL_ID: "Optional channel whose name shows the next Coriolis storm, such as Storm in 2d 4h, updated every 10 minutes (needs Manage Channels). Empty turns it off.",
    WEEKLY_RECAP_CHANNEL_ID: "Optional channel where the bot posts each closed week's Solaris race and dungeon runs race winners once. Needs the dashboard. Empty turns it off.",
    WEEKLY_RECAP_ROLE_ID: "Optional role to ping with each weekly race results post. Empty pings nobody.",
    GUIDES_CHANNEL_ID: "Optional forum channel for the bot's Dune: Awakening guides (quests, dungeons, Deep Desert). Needs DATABASE_URL. Empty turns it off.",
    GAME_TIPS_CHANNEL_ID: "Optional forum channel for the bot's Dune: Awakening tips posts. Empty turns it off.",
    BUILDS_CHANNEL_ID: "Optional forum channel for the bot's character build and base building guides. Empty turns it off.",
    CRAFTING_CHANNEL_ID: "Optional forum channel for the bot's crafting, gear and vehicle guides. Empty turns it off.",
    RESOURCES_CHANNEL_ID: "Optional forum channel for the bot's resource farming guides. Empty turns it off.",
    GUIDE_SCOUT: "on (default) to have the bot find new Dune: Awakening guides on the web and post them in the guide forums; off to stop it.",
    WELCOME_DM: "on (default) to DM new members quick-start buttons (link character, pick roles, start here) in their language; off to stop it. Needs DATABASE_URL.",
    GUIDE_SCOUT_HOURS: "Hours between checks for new guides (1-168). Empty uses 6.",
    GUIDE_SCOUT_POSTS_PER_RUN: "Most new guide posts per check (1-20). Empty uses 3.",
    GUIDE_SOURCES: "on (default) to end guide posts with a line crediting the sites they are based on; off hides it.",
    LEADERBOARD_SOLARIS_CHANNEL_ID: "Optional channel for the live Solari leaderboard post (weekly race and all-time top 10), edited when the standings change. Empty turns it off.",
    LEADERBOARD_DUNGEONS_CHANNEL_ID: "Optional channel for the live dungeon records post (weekly runs race and fastest runs). Empty turns it off.",
    LEADERBOARD_PLAYTIME_CHANNEL_ID: "Optional channel for the live playtime leaderboard post (most time played). Empty turns it off.",
    LEADERBOARD_PVP_CHANNEL_ID: "Optional channel for the live PvP leaderboard post (most player kills, with deaths and K/D ratio). Empty turns it off.",
    LEADERBOARD_ICE_CHANNEL_ID: "Optional channel for the live Processed Ice leaderboard post (carried plus stored in owned bases). Empty turns it off.",
    LEADERBOARD_BUILDERS_CHANNEL_ID: "Optional channel for the live top base builders post (most building pieces across owned bases). Empty turns it off.",
    LEADERBOARD_REFRESH_MINUTES: "Minutes between live leaderboard checks (1-60). Empty uses 2.",
    GAME_CHAT_AI: "Players ask the chatbot in game map chat by starting a message with the trigger word. On when the chat bridge and chatbot are on; set off to stop it.",
    GAME_CHAT_AI_TRIGGER: "Word a map chat message starts with to ask the chatbot. Default Arrakis.",
    GAME_CHAT_AI_TAG: "Tag in front of the chatbot's game chat answers, shown as [tag]. Default Arrakis AI; empty drops it.",
    GAME_CHAT_AI_COOLDOWN_SECONDS: "Seconds a player waits between two game chat questions (0-3600). Default 15.",
    GAME_CHAT_AI_PER_MAP_PER_MINUTE: "Most game chat answers per map per minute (1-60). Default 6.",
    GAME_CHAT_AI_MAX_LENGTH: "Longest game chat answer in characters (80-2000). Default 400.",
    GAME_CHAT_AI_GUILD_CHAT: "on to also answer Arrakis questions in guild chat, in that guild's chat only. Needs write on chat.guild.* and read on chat.intercept.",
    GAME_CHAT_AI_GUILD_IDS: "Optional game guild IDs for guild chat answers, separated by commas. Empty means every guild the Console lists.",
    CHAT_BRIDGE_PROXIMITY_INTERCEPT: "On by default with proximity: picks up chat.proximity copies from chat.intercept through a private filter. Set off to stop it.",
    VOICE_GUILD_ID: "Optional Discord server ID override for voice rooms; otherwise GUILD_ID is used.",
    MUSIC_GUILD_ID: "Optional Discord server ID override for music; otherwise GUILD_ID is used.",
    ALLOWED_GUILD_IDS: "Comma-separated Discord server IDs the bot may stay in. Defaults to GUILD_ID; the bot leaves any other server.",
    TOTAL_SHARDS: "Number of Discord shards. Keep 1 for a single server; use auto only for very large multi-server installs.",
    DATABASE_POOL_MAX: "PostgreSQL connections for commands, panels and tickets. Default 10.",
    DATABASE_BACKGROUND_POOL_MAX: "PostgreSQL connections for the message archive and XP. Default 5.",
    DATABASE_STATEMENT_TIMEOUT_MS: "Longest a single database statement may run, in milliseconds. Default 15000.",
    MESSAGE_ARCHIVE_RETENTION_DAYS: "Delete archived messages older than this many days. 0 keeps everything. Deletion cannot be undone.",
    ANNOUNCEMENT_CHANNEL_ID: "Changelog channel. Use a forum channel for one tagged post per release; text channels get a post plus a notes thread.",
    RUNTIME_METRICS_INTERVAL_SECONDS: "Seconds between runtime health checks. The console prints a summary every 30 minutes and warns at once on problems. 0 turns them off. Default 60.",
    HEALTH_FILE: "Optional path the bot rewrites with its latest health snapshot, such as /home/container/health.json.",
    RESOURCE_REPORT_FILE: "Optional path for a report of the bot's memory, processor and disk use over the last 30 days, such as /home/container/resource-report.md.",
    GUILD_ROSTER_CHANNEL_ID: "Optional Discord channel ID where the bot keeps one roster message per in-game guild, listing character names. Use a channel only the bot posts in.",
    AUTO_UPDATE_ENABLED: "Check GitHub for verified releases and install them safely. Custom files are never overwritten.",
    AUTO_UPDATE_ON_STARTUP: "Check for an update each time the server starts.",
    AUTO_UPDATE_CHANNEL: "stable installs normal releases only; prerelease also installs release candidates.",
    AUTO_UPDATE_INTERVAL_MINUTES: "Minutes between checks of GitHub for a new release (2-10080). Without a GitHub token the supervisor waits at least 5.",
    AUTO_UPDATE_WINDOW_UTC: "Optional HH:MM-HH:MM UTC window for background installs, for example 03:00-05:00. Empty allows any time.",
    AUTO_UPDATE_HEALTH_SECONDS: "Seconds a new version must stay up after starting before it is kept (30-900).",
    AUTO_UPDATE_GITHUB_TOKEN: "Optional read-only GitHub token for release checks and downloads (needed for 2-minute checks; no scopes or write access).",
    LOG_COLOR: "Console colours: auto (terminal or Pterodactyl), always or never.",
    SUGGESTIONS_AUTOPILOT: "Follow the GitHub repositories and move suggestion statuses automatically.",
    SUGGESTIONS_GITHUB_REPOS: "Comma-separated owner/name repositories the suggestion autopilot reads.",
    SUGGESTIONS_GITHUB_TOKEN: "Optional read-only GitHub token for the suggestion autopilot. Never needs write access.",
    AUTO_UPDATE_SIGNAL_URL: "Optional dashboard release signal (https://your-dashboard/api/v2/updates/signal). With it, a new release installs within seconds of being published instead of at the next scheduled check.",
    AUTO_UPDATE_SIGNAL_SECONDS: "Seconds between release-signal checks (5-3600).",
    AUTO_UPDATE_WEBHOOK_PORT: "Optional free port (an extra allocation) where the bot takes GitHub's release webhook directly. Needs UPDATE_WEBHOOK_SECRET.",
    UPDATE_WEBHOOK_SECRET: "Secret of the GitHub release webhook (32+ characters), used with AUTO_UPDATE_WEBHOOK_PORT.",
    PTERODACTYL_URL: "Optional panel address, such as https://panel.example.com. With an application key, every update brings this server's egg, startup command and Docker image in line with the release.",
    PTERODACTYL_APPLICATION_KEY: "Optional application API key (ptla_…) with Servers read and write, plus Nests and Eggs read (Pterodactyl) or Eggs read and write (Pelican). Used only by the update supervisor; the bot never sees it.",
    PTERODACTYL_SYNC: "true keeps the panel in line with each release (needs PTERODACTYL_URL and an application key); false turns the panel integration off.",
    PTERODACTYL_EGG_SYNC: "true updates this server's egg (variables, defaults, install script, images) to each release; false only syncs the startup command and Docker image.",
    PTERODACTYL_ADMIN_USER: "Optional panel administrator user name or email. Pterodactyl's API cannot edit eggs, so with this and the password each update imports the new egg through the admin area. Needs reCAPTCHA off.",
    PTERODACTYL_ADMIN_PASSWORD: "Password of PTERODACTYL_ADMIN_USER. Used only by the update supervisor to update the egg; the bot never sees it.",
    PTERODACTYL_ADMIN_TOTP_SECRET: "Optional authenticator secret (base32) of PTERODACTYL_ADMIN_USER when that account uses two-factor authentication.",
    PTERODACTYL_CLIENT_KEY: "Optional client API key (ptlc_…) of an account that can restart this server. Lets the supervisor restart once after the panel settings changed.",
    AUTO_UPDATE_ATTESTATION: "check (recommended) requires each new release to carry a signed build provenance attestation from this repository; off skips it.",
  };
  const name = labels[key] ?? key.split("_").map((word) => word === "ID" ? "ID" : word[0] + word.slice(1).toLowerCase()).join(" ");
  return {
    name,
    description: details[key] ?? comments[key] ?? `${required ? "Required" : "Optional"} bot setting (${key}). See the notes beside it in .env.example.`,
    env_variable: key,
    default_value: defaultValue,
    // Every setting is viewable and editable in the server's Startup tab credentials included, so
    // the server owner can manage the whole configuration from the panel. Anyone with Startup access sees them.
    user_viewable: true,
    user_editable: true,
    rules: RULES[key] ?? (required ? "required|string" : "nullable|string"),
    field_type: "text",
  };
});

variables.unshift(
  { name: "Release Tag", description: "Version to install and stay on, such as v2.1.0, or latest to follow the update channel.", env_variable: "RELEASE_TAG", default_value: "latest", user_viewable: true, user_editable: true, rules: "required|string|max:16", field_type: "text" },
  { name: "Allow Unverified Release", description: "Allow an older release without a checksum; leave false for normal installations.", env_variable: "ALLOW_UNVERIFIED_RELEASE", default_value: "false", user_viewable: true, user_editable: true, rules: "required|string|in:true,false", field_type: "text" },
);

const names = variables.map((variable) => variable.env_variable);
if (new Set(names).size !== names.length) throw new Error("Duplicate .env.example variable names.");

const egg = {
  _comment: "Import this PTDL_v2 egg into a Pterodactyl nest. Generated from .env.example by scripts/generate-pterodactyl-egg.mjs.",
  meta: { version: "PTDL_v2", update_url: null },
  exported_at: "2026-09-21T00:00:00+00:00",
  name: "Arrakis Control Bot",
  author: "realxkenny@users.noreply.github.com",
  description: "Arrakis Control Discord bot. Installs a checksummed GitHub release using Node.js 24.",
  features: null,
  docker_images: { "Node.js 24": "ghcr.io/ptero-eggs/yolks:nodejs_24" },
  file_denylist: [],
  startup: "cd /home/container && exec node scripts/updater/supervisor.mjs",
  config: {
    files: "{}",
    startup: JSON.stringify({ done: "Discord shard" }),
    logs: "{}",
    stop: "^C",
  },
  scripts: {
    installation: {
      script: installationScript,
      container: "node:24-bookworm",
      entrypoint: "bash",
    },
  },
  variables,
};

const destination = path.join(root, "pterodactyl", "egg-arrakis-control-bot.json");
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, `${JSON.stringify(egg, null, 2)}\n`);
process.stdout.write(`Wrote ${destination} with ${variables.length} environment variables.\n`);
