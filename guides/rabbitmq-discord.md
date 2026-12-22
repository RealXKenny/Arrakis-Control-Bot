# RabbitMQ ↔ Discord setup for Dune: Awakening

## Setup order and machines

This guide describes this bot's map-chat bridge with the [Red-Blink self-hosting stack](https://github.com/Red-Blink/dune-awakening-selfhost-docker). The working deployment used director image `2111270-0-shipping`. Game schemas and routing keys may change between releases; inspect them before applying SQL.

1. On the **game/RabbitMQ host**, identify the existing game broker, listener, authentication backend and map bindings.
2. In the **game PostgreSQL database**, create or verify the chat persona. This is not the bot's ticket database.
3. On the **RabbitMQ host**, configure the dedicated broker user and certificate trust.
4. On the **bot machine**, configure Discord permissions and `.env`, then build and restart the bot.
5. Fully restart the **game client** after persona changes and test both directions.

The bot initiates an outbound AMQP connection to the game broker. Do not install a separate empty RabbitMQ broker on the bot machine: the game clients and bot must use the same broker/vhost. No RabbitMQ management API credentials are used by this bridge.

## Inspect the existing game broker

Run these read-only commands on the Linux game host. Replace the container name if your installation uses another one.

```bash
docker exec dune-rmq-game rabbitmq-diagnostics listeners
docker port dune-rmq-game
docker exec dune-rmq-game rabbitmqctl list_exchanges -p / name type
docker exec dune-rmq-game rabbitmqctl list_bindings -p / source_name destination_name destination_kind routing_key
docker exec dune-rmq-game rabbitmqctl eval 'application:get_env(rabbit, auth_backends).'
docker exec dune-rmq-game rabbitmqctl eval 'application:get_env(rabbitmq_auth_backend_cache, cached_backend).'
```

Expect `chat.map` to exist as a direct exchange. Inspect bindings while someone is in the target map: player queues may only exist while connected. The map keys in this guide are the requested deployment configuration, not a claim that every game version uses identical names or PvP settings.

If a listener needs publishing, modify the hosting stack's persistent configuration. For example, `31982:5671` publishes container TLS port 5671 on host port 31982 **only if inspection confirms 5671 is the actual TLS listener**. Apply changes using the stack's normal deployment procedure. Do not replace its existing service definitions or expose the management UI to make AMQP work.

## Database preparation

The persona is a synthetic chat sender, not a Steam login. Its three identity values serve different purposes:

| Value | Example | Used by |
| --- | --- | --- |
| Hex/FLS ID | `5E121CE000000004` | RabbitMQ username, AMQP userId, account `user` |
| Funcom ID | `ArrakisControl#0001` | `CHAT_BRIDGE_FUNCOM_ID`, game sender lookup |
| Character name | `Arrakis Control` | Game display name |

Account IDs, player-state row IDs and actor IDs are numeric database identifiers, not interchangeable with that hex string. One persona can send to all configured maps; do not create seven copies of it.

### Inspect before creating anything

Back up the game database through your normal hosting procedure. Run this in its SQL editor:

```sql
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'dune'
  AND table_name IN ('encrypted_accounts', 'encrypted_player_state', 'actors')
ORDER BY table_name, ordinal_position;

SELECT id, "user", funcom_id, platform_id, platform_name
FROM dune.accounts
WHERE "user" = '5E121CE000000004'
   OR funcom_id = 'ArrakisControl#0001';

SELECT DISTINCT server_id
FROM dune.encrypted_player_state
WHERE server_id IS NOT NULL;

SELECT partition_id FROM dune.world_partition ORDER BY partition_id;
```

The inspected schema has encrypted account fields, `character_state = 'Active'` filtering in the player-state view, and numeric actor foreign keys. It does not use the generic `actors(actor_type, account_id)` or timestamp columns found in some external examples.

### New installation

Use [create-chat-persona.sql](sql/create-chat-persona.sql) as an editable template for this inspected schema. Set the unused hex ID, Funcom ID, display name, existing server ID, matching partition/map/dimension and three reserved actor IDs before execution. Coordinate actor ID allocation with the server operator; checking that an ID is unused today does not reserve it against future game allocation. Account and player-state row IDs use their database sequence defaults; if previous manual inserts left sequences behind, have the operator reconcile them before creation.

Run the whole transaction together. The template aborts on an existing persona, occupied actor IDs or missing server/partition. It supplies synthetic platform metadata and keeps the persona `Offline` with an `Active` character. SQL-only creation is specific to this schema and must be checked against future releases. The template was derived from the inspected schema and existing persona repair; it has not been executed against a fresh live game database.

If the persona already exists, skip creation. Inspect its lookup and fix only missing fields. [repair-arrakis-control-persona.sql](sql/repair-arrakis-control-persona.sql) preserves the earlier repair for account 57/state row 17 and its specific server ID. It is a deployment-specific reference, not an install script or something to rerun after a successful setup. It intentionally aborts if actor links already exist, and its server ID no longer exists on this deployment. To bring a persona back after a wipe, use [restore-chat-persona.sql](sql/restore-chat-persona.sql) instead (see [Persona missing after a server wipe](#persona-missing-after-a-server-wipe)).

### Verify the actual game lookup

```sql
SELECT p.*
FROM dune.get_players_info(
    ARRAY[ROW('ByFuncomId', 'ArrakisControl#0001')::dune.playeridentifier]
) AS p;
```

Check `player_id` (controller actor ID), `character_name`, `fls_id`, `funcom_id`, `platform_id` and `platform_name`. A query returning a row does not by itself prove the game can display it. In the working setup, the last two fields were initially null. After filling them with `redblink-console` and `RedBlink Console` and restarting the game client, the user confirmed Discord messages appeared.

For that existing persona only, this fills missing platform values without replacing populated fields:

```sql
BEGIN;
UPDATE dune.encrypted_accounts
SET encrypted_platform_id = COALESCE(encrypted_platform_id, dune.encrypt_user_data('redblink-console')),
    platform_name = COALESCE(platform_name, 'RedBlink Console')
WHERE "user" = '5E121CE000000004'
  AND dune.decrypt_user_data(encrypted_funcom_id) = 'ArrakisControl#0001';

SELECT id, "user", funcom_id, platform_id, platform_name
FROM dune.accounts WHERE "user" = '5E121CE000000004';
COMMIT;
```

Use the game's configured encryption functions/session; do not write plaintext into encrypted columns or change encryption setup. Fully exit Dune to the desktop and reopen it after repairing the persona. Do not copy another player's actors or Steam ID, and do not invoke a character-deletion notification to try to refresh chat.

### Persona missing after a server wipe

A wipe or reinstall of the game server can remove the persona from the game database and give the server a new server ID. Game → Discord keeps working (it never needs the persona), but Discord and dashboard messages stop appearing in game. RabbitMQ still confirms every publish, because the bridges' own queues are bound to the same map key, so the bot reports no failure and the dashboard shows **Sent**. The dashboard's Chat Bridge log then counts those sends as echoes, which only means the broker routed them.

Confirm it with the lookup above: no row, or a row missing `player_id` or the platform fields, is this case. Then find the live server ID; the one with the most characters and the latest activity is the one players use now:

```sql
SELECT server_id, count(*) AS characters, max(last_avatar_activity) AS last_activity
FROM dune.encrypted_player_state
WHERE server_id IS NOT NULL
GROUP BY server_id
ORDER BY last_activity DESC NULLS LAST;
```

Set that ID as `target_server` in [restore-chat-persona.sql](sql/restore-chat-persona.sql) and run the whole file. It keeps the persona's hex ID and Funcom ID, so the RabbitMQ user, its password and the bot and dashboard settings stay unchanged. It reuses whatever still matches exactly, recreates only the missing account, actors and player state, never deletes anything, and rolls everything back if a check fails or if `dune.get_players_info` does not return the expected persona at the end. Fully restart the game client afterwards and test all three directions. It restored this deployment's persona on 2026-12-15, when the server ID had changed from `vyM5wfCoT9aWcsCIJNnnQg`.

## RabbitMQ user and authentication backend

The commands below use the example persona hex ID; change it consistently if you chose another one.

```bash
docker exec dune-rmq-game rabbitmqctl list_users
docker exec -it dune-rmq-game rabbitmqctl add_user '5E121CE000000004'
docker exec -it dune-rmq-game rabbitmqctl authenticate_user '5E121CE000000004'
```

The interactive commands prompt for the password. Skip `add_user` for an existing user; use interactive `change_password` only when intentionally rotating its password. Enter the raw password here; URL encoding applies only to the bot connection URL.

An internal user can exist yet fail authentication if the broker only uses the game's HTTP backend. In this deployment, inspection returned `cache` backed by `http`. The persistent RabbitMQ configuration was extended to:

```ini
auth_backends.1 = cache
auth_cache.cached_backend = http
auth_backends.2 = internal
```

This retains game authentication first and adds an internal fallback. Apply this only when it matches the inspected configuration; preserve existing HTTP endpoint/cache settings. Edit the host-mounted or generated configuration source, not just an ephemeral container file. Restart the broker using the hosting stack during a maintenance window: this interrupts game messaging. Then recheck effective settings and authenticate the dedicated user. Backend ordering and per-vhost permissions are described in [RabbitMQ access control](https://www.rabbitmq.com/docs/access-control).

Grant the dedicated user access to this bridge's resources:

```bash
docker exec dune-rmq-game rabbitmqctl set_permissions -p / '5E121CE000000004' '^amq\.gen-.*$' '^(chat\.map|amq\.gen-.*)$' '^(chat\.map|amq\.gen-.*)$'
docker exec dune-rmq-game rabbitmqctl list_user_permissions '5E121CE000000004'
```

No administrator tag is required. These rules cover the current temporary queue and map exchange behavior; review them if that behavior changes.

## TLS certificate setup between machines

Inspect the public certificate paths in the broker's configuration:

```bash
docker exec dune-rmq-game sh -c 'grep -nE "^[[:space:]]*ssl_options\.(cacertfile|certfile)" /etc/rabbitmq/rabbitmq.conf'
docker exec dune-rmq-game cat /etc/rabbitmq/cert.pem
```

Adjust paths to the actual configuration. `certfile` is the server certificate; `cacertfile` is a CA bundle configured on the broker. The bot needs the trusted CA that issued the server certificate, which is not necessarily the same bundle used by the broker to validate clients. For an intentionally self-signed server certificate, that public certificate can be the explicit trust anchor. Never copy the private `keyfile` to the bot.

Transfer the appropriate public PEM certificate/chain to the bot host through a trusted channel and set `RABBITMQ_CA_FILE` to its local path. Inspect certificate subject alternative names with OpenSSL where available:

```bash
openssl x509 -in cert.pem -noout -subject -issuer -ext subjectAltName
```

Connect using a hostname covered by the certificate, or set `RABBITMQ_TLS_SERVERNAME` to the intended broker's certified DNS name when dialing another address. Do not disable TLS verification. This bot supports CA trust and username/password TLS connections; it does not expose client-certificate/key settings for deployments requiring mutual TLS. See [RabbitMQ TLS support](https://www.rabbitmq.com/docs/ssl).

## Bot and Discord configuration

Discord-to-game messages get an `[Owner]` label when the Discord sender holds `OWNER_ROLE_ID` in the source server. For example: `[Discord] [Owner] Kenny: hello`. The bridge checks the message member roles directly; no player link, verification, Discord Adapter or Console player-profile lookup is required for this label. Game-to-Discord messages show the game sender without an Owner tag.

Discord markup is turned into readable text before it reaches game chat (#82), because game chat shows plain text only: custom emoji become `:name:`, mentions show the person's display name (`@Chani`), the channel (`#deep-desert`) or the role (`@Fremen`) instead of an ID, slash commands become `/name`, Discord timestamps become a New York date and time, and links become their site (`youtube.com/…`, or `discord.gg/dune` when short). Bold, underline, strikethrough, spoiler, heading, subtext and quote markers are dropped and line breaks become spaces. Pictures, videos, files and stickers are named at the end (`[image]`, `[sticker: Shai-Hulud]`), so a picture posted without text still shows in game as `[Discord] Kenny: [image]`.

Pictures never reach the game (#138): game chat only gets a short note on the same line, after the name of who posted them. Several of one kind are counted (`[Discord] Kenny: our base [3 images]`), GIFs say `[GIF]`, spoilered attachments say so (`[spoiler image]`), and an attachment without a type is named from its file extension. A bare link to a picture or GIF (Tenor, Giphy, or a link ending in `.png`, `.jpg`, `.gif` and similar, such as a Discord attachment link) becomes `[GIF]` or `[image]` where it stood. A link in `<…>` (preview turned off in Discord) or a masked link stays a link. No image data, attachment link or file name is sent to the game. Names come from what Discord sent with the message and the bot's caches; the relay never waits on extra Discord requests, so an unknown mention shows as `@member`, `#channel` or `@role`. Unicode emoji are passed through unchanged.

The optional bridge connects directly from the bot machine to the game's RabbitMQ server. Each configured Discord channel sends human messages to its mapped game maps and receives their chat. Repeat a channel ID with different map keys to share one channel across maps. Discord messages appear through the registered game persona with `[Discord] Display Name: message` attribution. The first `: ` ends the name, so a colon in a display name is written without the space after it (`Shai: Hulud` appears as `[Discord] Shai:Hulud: message`); line breaks and other control characters in a name become spaces, and names are cut to 80 characters. Incoming messages display the in-game character name resolved from the Console player directory, using the exact Funcom ID in the AMQP message.

Add these variables to the bot machine's `.env` (replace the example IDs, host and password):

```dotenv
RABBITMQ_URL=amqps://5E121CE000000004:URL_ENCODED_PASSWORD@rabbit.example.com:31982/%2F
CHAT_BRIDGE_FUNCOM_ID="ArrakisControl#0001"
CHAT_BRIDGE_ROUTES='[{"guildId":"123456789012345678","channelId":"234567890123456789","map":"HaggaBasin.0"},{"guildId":"123456789012345678","channelId":"234567890123456789","map":"Survival_1.dim_1"},{"guildId":"123456789012345678","channelId":"234567890123456789","map":"DeepDesert_1.0"},{"guildId":"123456789012345678","channelId":"234567890123456789","map":"DeepDesert_1.dim_1"},{"guildId":"123456789012345678","channelId":"234567890123456789","map":"SH_Arrakeen.0"},{"guildId":"123456789012345678","channelId":"234567890123456789","map":"SH_HarkoVillage.0"},{"guildId":"123456789012345678","channelId":"234567890123456789","map":"Survival_1.dim_0"}]'
# For a private CA, specify a PEM CA certificate file on the bot machine:
# RABBITMQ_CA_FILE=C:/certificates/rabbitmq-ca.pem
# If dialing an IP/different host, set the DNS identity expected in the certificate:
# RABBITMQ_TLS_SERVERNAME=dune-rmq-game
```

Use the RabbitMQ host's reachable DNS name or IP, not `localhost` or a Docker service name belonging to the other machine. The port must be the published **AMQP/AMQPS listener**, not the management web UI port. `31982` is the supplied guide's example; use your deployment's actual port. Use a DNS name matching the TLS certificate. The bridge verifies certificates and supports a private CA without disabling verification. Plain `amqp://` also works for a trusted private network/VPN with a plaintext AMQP listener; `amqps://` is recommended between machines. URL-encode special characters in credentials (`@` → `%40`, `#` → `%23`, `/` → `%2F`). `/%2F` selects the root virtual host.

Keep `CHAT_BRIDGE_FUNCOM_ID` quoted in `.env`: an unquoted `#` starts a dotenv comment and would remove the discriminator from the sender identity.

For native sender lookup, the persona must resolve through `dune.get_players_info`, including its controller ID, character name and platform metadata. On this deployment, populating `encrypted_platform_id` and `platform_name`, followed by a full game-client restart, resolved missing sender information. Keep `CHAT_BRIDGE_DISPLAY_NAME` unset for the verified native-name path; the optional explicit-name override is not a substitute for a valid persona.

`RABBITMQ_TLS_SERVERNAME` sets the expected certificate DNS identity and TLS SNI while keeping the connection address from `RABBITMQ_URL`. Set it only to the intended broker's certificate name; certificate-chain and name verification remain enabled.

On the RabbitMQ machine, publish the listener port from its container if applicable and allow inbound TCP to that port from the bot machine through the host/cloud firewall. Only an outbound connection is needed on the bot machine; the bot does not run an HTTP chat server. For example, test reachability from Windows with `Test-NetConnection rabbit.example.com -Port 31982`. A successful TCP test does not verify TLS or authentication.

Before enabling chat, register the external persona using the database preparation section below, with IDs appropriate to the actual deployment. The RabbitMQ username must be that persona's 16-character hex account ID, and `CHAT_BRIDGE_FUNCOM_ID` must be its matching Funcom ID. The bot does not create database identities or alter game tables. Game clients may discard messages when the persona is missing or mismatched.

The broker user needs access to the game's vhost, publishing and reading `chat.map`, and creating/binding/consuming its own generated `amq.gen-*` queue. RabbitMQ management administrator tags and HTTP management credentials are not needed. For a dedicated bridge user on vhost `/`, a starting resource-permission rule is:

```sh
rabbitmqctl set_permissions -p / "5E121CE000000004" '^amq\.gen-.*$' '^(chat\.map|amq\.gen-.*)$' '^(chat\.map|amq\.gen-.*)$'
```

The game's `chat.map` exchange must already exist. The bridge binds a separate temporary queue to the exact map keys; it does not consume player queues. Map chat uses `chat.map`; proximity chat is optional and off by default, see [Proximity chat](#proximity-chat). Verify that your game deployment publishes the desired map traffic through `chat.map`. Map keys are case-sensitive. The example includes all seven requested keys: `HaggaBasin.0`, `Survival_1.dim_1`, `DeepDesert_1.0`, `DeepDesert_1.dim_1`, `SH_Arrakeen.0`, `SH_HarkoVillage.0`, `Survival_1.dim_0`. These are configurable routing keys, not a fixed allowlist: add future maps in `CHAT_BRIDGE_ROUTES` and restart the bot. Verify exact keys against the live broker bindings; map names and dimensions can differ by deployment. Incoming Discord messages retain their source map label. Game messages are not rebroadcast into other game maps. A Discord channel can have multiple map routes; multiple channels can also share a map. Duplicate channel/map pairs are rejected. Each outgoing map publish has its own message ID and confirmation; a failed route does not prevent attempts to the remaining maps. The shard owning each configured guild starts that guild's routes. Run only one bot deployment.

Enable **Message Content Intent** in the Discord Developer Portal. Grant View Channel, Send Messages, Read Message History and Manage Webhooks in each mapped channel; members who can write there can send to game chat. Only new human text messages are relayed. Bots, webhooks, DMs, attachments-only messages and edits are ignored. Discord mentions are disabled for game messages. Echoes from the bridge persona and recent duplicate game message IDs are suppressed.

Restart the bot after configuration changes. Leave `RABBITMQ_URL` unset to disable chat. The bridge uses heartbeats, bounded queues and automatic reconnects with delays up to 30 seconds. It relays live chat: downtime can lose messages, failed Discord deliveries are discarded with a warning, and outgoing messages are not automatically retried because delivery may be uncertain. Broker confirmation means RabbitMQ accepted a message, not that a game client displayed it. Discord text plus attribution is limited to 2,000 characters; longer outbound messages get a failure reply and oversized incoming Discord output is truncated.

After enabling, send one message in the configured Discord channel and one in the corresponding game map. Check both directions and verify the Discord message appears only once. Local automated tests cover serialization, routing, filtering, reconnects and shutdown; a live game/broker smoke test is still required for your deployment. See the [amqplib API documentation](https://amqp-node.github.io/amqplib/channel_api.html) for connection and publisher-confirm behavior.

### Map reference

| Routing key supplied for this setup | Discord label |
| --- | --- |
| `HaggaBasin.0` | Hagga Basin |
| `Survival_1.dim_1` | Hagga Basin PvP |
| `DeepDesert_1.0` | Deep Desert PvP |
| `DeepDesert_1.dim_1` | Deep Desert PvE |
| `SH_Arrakeen.0` | Arrakeen |
| `SH_HarkoVillage.0` | Harko Village |
| `Survival_1.dim_0` | World Overmap |
| `PolarCap_1.0` | Polar Cap |

Use actual broker bindings to resolve discrepancies with these labels. Configuring a key does not create a game map. Because the bridge has its own receive queue, a broker confirmation can occur even when no game player is subscribed to that map.

Discord displays readable labels such as `**[Hagga Basin] Player#1234:** hello`.
The labels affect presentation and delivery-failure replies only; `.env` routes,
AMQP publishing, queue bindings and duplicate detection keep the original keys.
Unknown future map keys are displayed unchanged until a label is added in
`src/modules/chat/mapChatLabel.ts`.

The configuration example shares one Discord channel across all seven maps. Replace both example Discord IDs with your server/channel IDs (enable Developer Mode in Discord to copy them). To separate maps, use a different `channelId` on each desired route. The parser accepts up to 100 unique channel/map pairs and keys of the form `Name.Dimension`, with letters, digits and underscores in each component. Arbitrary new keys following that format require only a configuration change; different future protocols may require code updates.

### Build and start

On the bot host, from the repository directory:

```powershell
npm ci
npm run build
npm start
```

For development, use `npm run dev` instead of the production start. Stop the previous instance first; two deployments can relay duplicates. The base bot still requires `TOKEN`, `CONSOLE_URL` and `CONSOLE_API_KEY`, as described in the [main README](../README.md). The RabbitMQ settings do not replace these values.

Verify startup logs list all configured routes and report that the map consumer is active. For each map with an online player, send a uniquely identifiable short Discord message, verify it in game, then send a game message and verify its map label in Discord. A partial-failure reply lists unconfirmed maps; some other maps may already have received the message, so avoid resending blindly.

### How game chat looks in Discord

Each game line is posted under the player's name and the chat it came from, such as **Keane · Hagga Basin** or **Keane · Proximity**, with the player's own Dune icon, so Discord groups a player's lines like a normal conversation. Game chat AI answers show as **Arrakis AI · Hagga Basin** with the bot's avatar. The bot posts these through one webhook per channel named `Arrakis Chat Bridge`, which it creates the first time (it needs **Manage Webhooks**) and reuses after that. Without that permission it posts plain lines as itself instead, like `` **Keane** `Hagga Basin` text ``, logs it once, and tries again after 10 minutes. `CHAT_BRIDGE_WEBHOOKS=off` always uses the plain lines. A character name containing "discord" or "clyde" (which Discord refuses for webhooks) also gets a plain line.

Each player gets one of 120 icons, picked at random from the unused ones the first time they speak and stored in the `bot_chat_avatars` table (one row per Funcom ID; an icon belongs to one player only, and `last_seen_at` records when they last spoke). Once all 120 are taken, a new player gets the icon of the player who has been quiet longest, if that player has not spoken in relayed chat for 30 days; the quiet player gets a new icon when they come back. Only when all 120 owners spoke in the last 30 days do new players get one of Discord's default avatars (logged once). The pictures are served by the dashboard at `<DASHBOARD_URL>/api/assets/chat-avatars/001.png` to `120.png`, so this needs `DASHBOARD_URL`, PostgreSQL and webhooks; without them players get default avatars. Deleting a row frees that icon.

At startup the bot logs `Player icons are on` when the dashboard serves the icons, or `Player icons are not loading` with the reason (HTTP status, redirect or connection error). Open `<DASHBOARD_URL>/api/assets/chat-avatars/001.png` in a private browser window: if it doesn't show the icon there, Discord can't load it either. Common causes are a dashboard older than 2.0.19, a `DASHBOARD_URL` that is not the public address, and a firewall or Cloudflare bot protection in front of the dashboard (allow `/api/assets/*`).

### Old relay lines cleanup

After the update to 2.0.20 the bot removes, once per bridge channel, its own relay lines in the pre-2.0.19 format (`**[Hagga Basin] Keane:** text`). It reads back up to 50,000 messages per channel, bulk-deletes lines younger than 14 days (needs Manage Messages, otherwise one by one) and deletes older ones one by one. Member messages, webhook lines and the bot's other posts are never removed. A finished channel is recorded in the `bot_chat_cleanups` table and never cleaned again; an interrupted run starts over on the next start. Needs PostgreSQL; `CHAT_BRIDGE_CLEANUP=off` skips it.

### In-game character names in Discord

The bridge reads paginated `GET /api/players` using the existing `CONSOLE_URL` and `CONSOLE_API_KEY` (`players:read` scope). It matches `funcom_id` exactly and displays `character_name`; Discord linking and Adapter authentication are not required. See the [Console API reference](https://github.com/Red-Blink/dune-awakening-selfhost-docker/blob/main/docs/console/API-REFERENCE.md#players).

The directory is shared across routes and refreshed every minute, so renamed characters may take up to a minute to update. The online character is preferred when an account has older offline characters. Ambiguous matches, missing names, insufficient API permissions or a lookup exceeding 1.5 seconds fall back to the original sender ID without dropping chat. Failed refreshes wait 15 seconds before retrying. Directory reads are bounded to 25 pages of 200 rows; a larger or malformed directory falls back rather than assigning potentially incorrect names from incomplete data. Names are escaped for Discord; the original sender ID remains in use for echo suppression.

## Proximity chat

Proximity (nearby) chat is what players say to whoever is standing close to them in game. The bridge can relay it to Discord. It is off by default because it takes local conversations to everyone who can read the Discord channel; turn it on only if that is your server's policy and players know about it.

Proximity is **receive-only**: Discord messages still go to map chat. Whispers, guild, party and any other chat type are never relayed.

```dotenv
# Turn it on. With nothing else set, proximity chat posts in each map's normal bridge channel.
CHAT_BRIDGE_PROXIMITY=on
# Optional: send proximity chat to its own channel(s) instead. Leave "map" out to catch every map.
CHAT_BRIDGE_PROXIMITY_ROUTES='[{"guildId":"123456789012345678","channelId":"345678901234567890"}]'
# On by default once proximity is on. Set off only to stop the chat.intercept listener.
# CHAT_BRIDGE_PROXIMITY_INTERCEPT=on
```

Setting `CHAT_BRIDGE_PROXIMITY_ROUTES` on its own also turns proximity on; `CHAT_BRIDGE_PROXIMITY=off` always wins. Proximity messages show as `**[Proximity] Player:** hello`. A route with a `map` key only gets proximity chat known to come from that map; copies from `chat.intercept` carry no map, so they go to routes without one.

### How the bridge picks up proximity chat

The game redirects proximity chat to the `chat.proximity` exchange, and the broker's `chat.intercept` topic exchange receives a copy of every chat message with the original destination in the `redirect_exchange` header. The bridge taps that feed without ever receiving whispers:

1. It opens a separate connection with its own temporary `amq.gen-*` queue.
2. It declares a private, auto-deleting, internal **headers** exchange named `arrakis-chat-filter-<random>`.
3. It binds its queue to that filter with `x-match: all` and `redirect_exchange: chat.proximity`, so only proximity copies can reach it.
4. It then binds the filter to `chat.intercept` with `#`.

Filtering happens inside RabbitMQ, before anything reaches the bot. Whispers, guild and party copies are dropped by the broker; they never enter the bot's queue. The bot checks again on arrival: only `text_chat` messages redirected to `chat.proximity` with `m_ChannelType: "Proximity"` are posted. The speaker is the broker-authenticated AMQP user (`user_id`), not a field the sender wrote; the name shown is the character name looked up from the payload's Funcom ID, falling back to the name in the payload. Copies are merged by a hash of the sender and the game's message ID, so a message is posted once. The bridge's own messages are skipped. When the connection closes, the queue goes, and the filter exchange deletes itself with it.

The bridge user needs permission for the filter exchange and read access to `chat.intercept`:

```bash
docker exec dune-rmq-game rabbitmqctl set_permissions -p / '5E121CE000000004' '^(amq\.gen-.*|arrakis-chat-filter-.*)$' '^(chat\.map|amq\.gen-.*|arrakis-chat-filter-.*)$' '^(chat\.map|chat\.intercept|amq\.gen-.*|arrakis-chat-filter-.*)$'
```

This replaces the user's permissions; adapt it if the user needs more. A refused or failing intercept listener retries on its own and never stops map chat; its log line names the step that failed (for example `creating the private chat filter exchange` means the configure permission is missing).

After restarting, the log shows `RabbitMQ chat.intercept listener ready; only chat.proximity copies are let through.` The bot also logs each chat type the first time it sees it on each feed, without the message text, for example `Chat bridge first saw "Proximity" chat on chat.intercept.`

## Choosing which chats each channel relays

The routes above decide which Discord channels are bridge channels and for which maps. Staff with **Manage Channels** then choose, per bridge channel, what it carries with `/server chat-relay` (replies are private):

| Choice | Option | What it does |
|---|---|---|
| Map chat | `map-chat` | Shows the game's map chat (and the game chat AI's map replies) in the channel. |
| Proximity chat | `proximity-chat` | Shows proximity chat in the channel, when the proximity relay is on and the channel is one of its destinations. |
| Discord to game | `to-game` | Sends messages written in the channel into the game's map chat. Off makes the channel read-only for the game. |

- `/server chat-relay action:set channel:#map-chat to-game:False` keeps the channel showing game chat but stops it sending. Options left out keep their current value; a channel never changed carries everything, as before.
- `/server chat-relay action:list` shows every bridge channel in the server and what it carries.
- `/server chat-relay action:reset channel:#map-chat` goes back to everything the routes allow.

A choice can only turn off what the routes carry: turning on proximity chat for a channel that is not a proximity destination is refused, and so is turning everything off (remove the channel from the routes instead). Changes apply at once, without a restart; other bot processes pick them up within five minutes. Choices are stored in the `bot_chat_relay_settings` table (created on start), so the command needs `DATABASE_URL`. Guild chat channels always relay both ways and are not covered.

## Staff broadcasts to every game chat

Staff send one message to the game chat of every bridged map at once with `/server broadcast` (#139), for example before a restart or when an event starts. It needs a configured staff role, the bridge and `DATABASE_URL`, and every reply is private.

- `/server broadcast action:send message:<text>` shows the line exactly as players will see it, `[Staff] <text>`, and the maps it goes to. Nothing is sent until the same staff member presses **Send to game chat** (valid once, for 5 minutes; **Cancel** drops it). The staff role is checked again on the press. Messages are one line of up to 500 characters; mentions, channels and emoji read as names, like relayed Discord messages.
- `/server broadcast action:history` lists the ten newest broadcasts with who sent them, when, how many maps confirmed them and the text.

Every broadcast is written to the `bot_game_broadcasts` table (created on start) before the first map is sent, so a broadcast that cannot be logged is not sent at all. It is then said once by **Arrakis Control** in each map listed in `CHAT_BRIDGE_ROUTES` for this server, copied to the maps' Discord bridge channels (the bot's own game lines are not relayed back otherwise), and a card goes to `AUDIT_CHANNEL_ID`. A map whose RabbitMQ publish is not confirmed is listed in the reply and the log and is never resent, because an unconfirmed publish may still have reached the game. As with every bridge message, broker confirmation is not proof that players saw it in game. Guild chats are not included.

## Storm and reboot warnings in game chat

With the bridge running, storm, Deep Desert wipe and reboot warnings are also said in game chat by **Arrakis Control** in every map listed in `CHAT_BRIDGE_ROUTES`, at the same time as the Discord pings. `GAME_CHAT_WARNINGS` turns each kind on or off (empty: all, `off`: none, or a list such as `storm,reboot`). Each kind also needs its Discord alert role. See [Game chat warnings](features.md#game-chat-warnings).

## Game chat AI

Players can ask the bot's chatbot a question straight from game chat. They start a **map chat** message with `Arrakis` and the question, and the answer comes back in the same map's chat a moment later:

```text
Desert Walker: Arrakis when is the next storm?
Arrakis Control: [Arrakis AI] @Desert Walker The next Coriolis storm hits in 2 hours.
```

It is on by default whenever both the chat bridge (`RABBITMQ_URL`) and the chatbot are on, and it uses everything the chatbot knows: the FAQ, staff-taught and learned answers, the command list, the live skills (storm, server status, top Solari and so on), web lookups and, when `CHATBOT_AI` is on, the bot's own AI model. With the AI model an answer can take 15 to 40 seconds on a CPU-only server. The question and the answer both show in the map's Discord bridge channel too.

```dotenv
# Set off to keep the AI out of game chat.
GAME_CHAT_AI=
# Word a message must start with, any case. "@Arrakis" and "Arrakis," work too; "I love Arrakis" doesn't.
GAME_CHAT_AI_TRIGGER=Arrakis
# Tag in front of each answer, shown as [Arrakis AI]. Empty drops it.
GAME_CHAT_AI_TAG=Arrakis AI
# Seconds a player waits between two questions; extra questions are ignored quietly.
GAME_CHAT_AI_COOLDOWN_SECONDS=15
# Most answers per map per minute.
GAME_CHAT_AI_PER_MAP_PER_MINUTE=6
# Longest answer in characters, tag and player name included. Longer answers are cut at a sentence.
GAME_CHAT_AI_MAX_LENGTH=400
```

What to know:

- It only listens on maps in `CHAT_BRIDGE_ROUTES`, and answers with the knowledge of the Discord server that map is routed to.
- Answers go to the chat the question came from. In map chat everyone on that map sees them. Guild chat is optional, see below. Proximity and whisper chat are never answered.
- Answers are sent by the bridge persona, the same way Discord messages reach the game, so they need no extra broker permissions. The bot never answers its own messages.
- Game players aren't Discord members, so `CHATBOT_ACCESS` and `CHATBOT_CHANNEL_IDS` don't apply. Reminders ("remind me in 10 minutes…") only work in Discord.
- Discord formatting is removed for the game: no bold, links, mentions or emoji, and Discord timestamps become New York times.

### Guild chat

In Dune: Awakening guild and party chat are the same channel. With `GAME_CHAT_AI_GUILD_CHAT=on`, "Arrakis" questions in guild chat are answered in that guild's chat, so only its members see them. Without guild chat channels (below), guild chat is never posted to Discord, and every other guild chat message is ignored: nothing is relayed, logged or kept.

```dotenv
GAME_CHAT_AI_GUILD_CHAT=on
# Optional: only these game guild IDs. Empty listens to every guild the Console lists, re-read every 10 minutes.
GAME_CHAT_AI_GUILD_IDS=
```

The game sends guild chat to one exchange per guild, `chat.guild.<guild ID>` (for example `chat.guild.16`), and copies it to `chat.intercept` with that name in the `redirect_exchange` header (found with the dashboard's `npm run chat:survey`). The bot taps `chat.intercept` through the same kind of private headers filter as proximity chat, with one exact binding per guild, so whispers and other guilds' traffic never reach it. Answers are published to `chat.guild.<id>` on the listener's own connection, so a refused publish never interrupts map chat. The broker user needs read on `chat.intercept` and write on `chat.guild.*`:

```bash
docker exec dune-rmq-game rabbitmqctl set_permissions -p / '5E121CE000000004' '^(amq\.gen-.*|arrakis-chat-filter-.*)$' '^(chat\.map|chat\.guild\..*|amq\.gen-.*|arrakis-chat-filter-.*)$' '^(chat\.map|chat\.intercept|amq\.gen-.*|arrakis-chat-filter-.*)$'
```

This replaces the user's permissions and also covers proximity chat. Guild chat answers are not live-tested yet: if questions are heard (the log shows `Chat bridge first saw "Guild" chat on chat.intercept`) but answers don't appear in game, the game may not deliver messages published straight to a guild exchange.

## Guild chat channels

Each in-game guild can get its own private Discord channel that carries its guild chat both ways (#81). Only members whose linked character is in that guild can see it, through the guild's Discord role from [guild roles](features.md#guild-roles), so `GUILD_ROLES=on` is required.

```dotenv
# on: one channel per guild role, relayed both ways. remove: delete every channel this made. off (default): nothing.
GUILD_CHAT_CHANNELS=on
# Optional: a category of your own for the channels. Empty: the bot makes its own (below).
GUILD_CHAT_CATEGORY_ID=
# Name of the category the bot makes. Empty: ༺・🛡️ GUILDS・༻. none: no category.
GUILD_CHAT_CATEGORY_NAME=
```

How it works:

- Every 5 minutes (on shard 0) the bot makes one channel per guild role, named like the server's other channels (`🛡️・sand-walkers`, with the `GUILD_ROLES_EMOJI` emoji; `guild-<guild name>` when that is `none`), and renames it when the guild is renamed. At most 5 channels are created and 10 changes made per pass; the rest follow on the next pass. A guild that loses its role loses its channel. A channel deleted by hand is made again.
- The channels go in one category: yours (`GUILD_CHAT_CATEGORY_ID`) or one the bot makes, `༺・🛡️ GUILDS・༻` (`GUILD_CHAT_CATEGORY_NAME`), in the style of categories like `༺・🌵 THE SIETCH・༻`. The bot's category is hidden from `@everyone` (each channel opens itself to its guild) and starts at the bottom of the channel list: move it where you like, rename it if you want, and the bot leaves it there. It is made again only if Discord says it was deleted. Channels made before the category, outside any category, are moved into it; a channel staff moved to another category stays there.
- Inside the category the guild channels are kept A–Z among the places they hold, so channels staff add to the category (rules, info) keep their places.
- Each channel hides from `@everyone` and lets the guild role view, write and read history. If the role's permission entry is removed by hand, the next pass puts it back. Administrators can still see every channel, as Discord always allows them.
- Game to Discord: the guild's chat from `chat.guild.<id>` is posted in its channel with the speaker's character name, through the same `chat.intercept` listener as the game chat AI's guild chat. That listener now runs for every guild with a channel, even with `GAME_CHAT_AI_GUILD_CHAT` off.
- Discord to game: a message in the channel goes to that guild's chat as `[Discord] Name: text` only when the writer holds the guild role. Anyone else who can see the channel (an administrator, for example) is not relayed. Like map chat, a send is not retried; if it can't be confirmed the bot replies in the channel.
- The bot needs **Manage Channels** and **Manage Roles**; without them the log says so and nothing is created. The broker user needs the guild chat permissions shown under [Guild chat](#guild-chat).
- To turn the feature off, set `GUILD_CHAT_CHANNELS=remove` and restart: every channel the bot made is deleted (their history goes with them), and so is the bot's category once nothing else is in it. Then set it to `off`. Setting `off` straight away leaves the channels in place, unrelayed.

The bot records the channels in the table `bot_guild_chat_channels` and its category in `bot_guild_layout` (both created on start). Like guild chat answers, sending into guild chat is not live-tested yet; the same note applies. **Rollback:** an older release ignores the table; run `GUILD_CHAT_CHANNELS=remove` once first (or delete the channels in Discord), then `DROP TABLE bot_guild_chat_channels;` (and `bot_guild_layout` once guild roles are gone too).

## Troubleshooting by symptom

| Symptom | Check |
| --- | --- |
| No bridge startup logs | `RABBITMQ_URL` is set in the running process environment; restart after edits. |
| Connection refused or timeout | Remote address, published AMQP listener, firewall and container health. |
| Certificate not trusted | Correct issuing CA/public self-signed certificate and readable bot-local PEM path. |
| `ERR_TLS_CERT_ALTNAME_INVALID` | URL hostname or `RABBITMQ_TLS_SERVERNAME` matches the intended certificate identity. |
| Password rejected / denied by HTTP service | Raw password, URL escaping, effective cache/HTTP/internal backend order. |
| Access refused while binding/publishing | Vhost and configure/write/read permissions for `chat.map` and `amq.gen-*`. |
| Discord messages never reach publish | Correct channel/guild IDs, Message Content Intent and bot permissions; only new human text is relayed. |
| Game → Discord works, reverse fails | Inspect the game log for sender lookup errors; verify the persona via `get_players_info` and restart the game after repair. After a server wipe, see [Persona missing after a server wipe](#persona-missing-after-a-server-wipe). |
| Broker confirms but no player sees text | Confirm live player bindings and client logs; broker confirms do not acknowledge display. |
| Only one map fails | Verify that exact case-sensitive map key against bindings while a player is there. |
| Duplicate messages | Stop duplicate bot deployments; check whether multiple separate channels intentionally share the map. |

### Inspect the game client log

On the Windows game client, the usual path is:

```text
%LOCALAPPDATA%\DuneSandbox\Saved\Logs\DuneSandbox.log
```

```powershell
Select-String -Path "$env:LOCALAPPDATA\DuneSandbox\Saved\Logs\DuneSandbox.log" -Pattern 'LogChat|LogPlayerInfoSubsystem|Received RMQ Message' | Select-Object -Last 30
```

The failure resolved during setup was:

```text
Received RMQ Message (Type: text_chat)
GetPlayerInfos - Couldn't get some of the playerinfos
StoreMessageInternal | Failed getting sender info!
```

This distinguishes receipt from successful sender resolution. Inspect the database result, platform metadata and game restart before changing payload casing, IDs or routing.

For director logs, use a UTC interval that includes time after the test. For example, a message at `21:09:54.842Z` is outside a cutoff of `21:09:54Z`:

```bash
docker logs --since '2026-09-17T21:09:50Z' --until '2026-09-17T21:10:05Z' dune-director 2>&1 | tail -n 150
```

Replace those example timestamps with your test time. Routine server state output and population-declaration errors do not establish a cause for a player-info failure. Remove credentials or private content before sharing logs.

## Operation and upgrades

Full JSON diagnostics were removed after setup; normal logs include connection state, routes and concise broker-confirmation counts without message bodies. There is no current `CHAT_BRIDGE_DEBUG_JSON` setting.

Keep the working native-name configuration and persona when adding maps. Update `CHAT_BRIDGE_ROUTES`, restart the bot and test newly added destinations. When updating the hosting stack, verify bindings, TLS certificates, effective authentication configuration and the persona lookup again. Keep changes in persistent hosting configuration so container recreation does not erase them.

To disable the bridge, unset `RABBITMQ_URL` and restart the bot. The exclusive receive queue is temporary. Retain the persona unless you deliberately perform a separate database cleanup; do not delete shared game accounts or actor records to disable relaying.

The bot does not replay missed chat or guarantee game-client display. Tests cover the current serializer, map routing, partial failures, duplicate suppression and reconnect lifecycle; compatibility with future game protocol changes must be verified in game.
