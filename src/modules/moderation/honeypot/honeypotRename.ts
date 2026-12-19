import { createHmac } from "node:crypto";
import { ChannelType, PermissionFlagsBits, ShardClientUtil, type Client } from "discord.js";
import type { HoneypotConfig } from "../../../infrastructure/config/honeypot.js";
import { createLogger } from "../../../client/logger.js";

const logger = createLogger("HONEYPOT");

/** Every name starts with this, so staff can still spot the trap in the channel list. */
const NAME_PREFIX = "🍯・";
const HOUR_MS = 60 * 60_000;

// Ordinary-looking channel words. Spam tools look for channels by name (and some skip anything called "honeypot"),
// so a name that changes and reads like any other community channel keeps the trap from being learned and avoided.
// Lowercase ASCII with no spaces, so Discord stores the name exactly as written.
const FIRST_WORDS = [
  "spice", "dune", "desert", "sand", "sietch", "arrakeen", "dust", "storm", "oasis", "caravan", "dew", "shield",
  "outpost", "harvest", "basin", "ridge", "canyon", "dune-sea", "trade", "guild", "water", "night", "sun", "wind",
] as const;
const SECOND_WORDS = [
  "chat", "lounge", "talk", "hangout", "corner", "camp", "market", "general", "commons", "plaza", "den", "hub",
  "crew", "tavern", "square", "meetup", "news", "banter", "watch", "notes", "trades", "lobby", "spot", "circle",
] as const;

/** The trap's names change at fixed UTC boundaries: slot n covers [n * interval, (n + 1) * interval). */
function renameSlot(now: number, renameHours: number): number {
  return Math.floor(now / (renameHours * HOUR_MS));
}

function wordPair(secret: string, channelId: string, slot: number): number {
  const digest = createHmac("sha256", secret).update(`honeypot-name:${channelId}:${slot}`).digest();
  return digest.readUInt32BE(0) % (FIRST_WORDS.length * SECOND_WORDS.length);
}

function nameFor(pair: number): string {
  return `${NAME_PREFIX}${FIRST_WORDS[Math.floor(pair / SECOND_WORDS.length)]}-${SECOND_WORDS[pair % SECOND_WORDS.length]}`;
}

/**
 * The trap channel's name for a time slot, such as `🍯・spice-lounge`.
 *
 * The name is derived (HMAC-SHA256) from a secret, the channel and the slot rather than drawn with Math.random, so it
 * needs no storage: after a restart, or on any shard, the bot computes the same name for the current slot and only
 * renames when the channel does not have it yet. Keyed with the bot token, the sequence can't be predicted from the
 * public channel ID. A slot never repeats the previous slot's name, so every rotation is a visible change.
 *
 * @param secret Key for the derivation (the bot token in production; any string in tests).
 * @param channelId The trap channel's ID.
 * @param slot The slot number from {@link renameSlot}.
 */
function honeypotChannelName(secret: string, channelId: string, slot: number): string {
  const pair = wordPair(secret, channelId, slot);
  const previous = wordPair(secret, channelId, slot - 1);
  const total = FIRST_WORDS.length * SECOND_WORDS.length;
  return nameFor(pair === previous ? (pair + 1) % total : pair);
}

const timers = new WeakMap<Client, NodeJS.Timeout>();
const warnedMissingPermission = new WeakSet<Client>();

/**
 * Gives the trap channel the name for the current slot. Only the name is edited: the topic, permissions and
 * position are left exactly as staff set them. Does nothing when the channel already has the name, so it is safe to
 * call on every start and every reconnect.
 *
 * @returns The name the channel now has, or undefined when it was not renamed (missing channel or permission).
 */
async function renameHoneypotChannel(client: Client, config: Readonly<HoneypotConfig>, now = Date.now()): Promise<string | undefined> {
  if (!config.renameHours || !client.user) return undefined;
  const channel = await client.channels.fetch(config.channelId);
  if (!channel || channel.type !== ChannelType.GuildText || channel.guildId !== config.guildId) {
    throw new Error("Honeypot channel must be a text channel in the configured guild to be renamed.");
  }
  const name = honeypotChannelName(client.token ?? config.channelId, config.channelId, renameSlot(now, config.renameHours));
  if (channel.name === name) return name;
  if (!channel.permissionsFor(client.user)?.has(PermissionFlagsBits.ManageChannels)) {
    // Warn once per process rather than every rotation; the trap still works under its current name.
    if (!warnedMissingPermission.has(client)) {
      warnedMissingPermission.add(client);
      logger.warn(`Honeypot channel ${config.channelId} keeps its name: grant the bot Manage Channels there to rotate it every ${config.renameHours} hours.`);
    }
    return undefined;
  }
  // edit({ name }) sends only the name; the topic and everything else on the channel stay untouched.
  await channel.edit({ name, reason: `Honeypot: rotating the trap channel name (every ${config.renameHours} hours)` });
  logger.info(`Honeypot channel ${config.channelId} renamed to ${name}.`);
  return name;
}

/**
 * Renames the trap now if it is due, then at every slot boundary (every `renameHours`, aligned to UTC midnight).
 * Runs only on the shard that owns the guild, and only once per client: a reconnect's second `ready` does not start a
 * second timer. A failed rename is logged and retried at the next boundary.
 */
function startHoneypotRename(client: Client): Promise<void> {
  const config = client.honeypot?.config;
  if (!config?.renameHours || timers.has(client)) return Promise.resolve();
  const ownerShard = ShardClientUtil.shardIdForGuildId(config.guildId, client.shard?.count ?? 1);
  if (client.shard && !client.shard.ids.includes(ownerShard)) return Promise.resolve();
  const intervalMs = config.renameHours * HOUR_MS;

  const schedule = (): void => {
    // A small delay past the boundary keeps a timer that fires a millisecond early from computing the old slot.
    const wait = intervalMs - (Date.now() % intervalMs) + 1_000;
    const timer = setTimeout(() => {
      renameHoneypotChannel(client, config)
        .catch((error: unknown) => logger.warn(`Unable to rename the honeypot channel: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => { if (timers.get(client) === timer) schedule(); });
    }, wait);
    timer.unref?.();
    timers.set(client, timer);
  };
  schedule();
  return renameHoneypotChannel(client, config).then(() => undefined);
}

/** Stops the rotation timer (shutdown). */
function stopHoneypotRename(client: Client): void {
  const timer = timers.get(client);
  if (timer) clearTimeout(timer);
  timers.delete(client);
}

export { honeypotChannelName, renameHoneypotChannel, renameSlot, startHoneypotRename, stopHoneypotRename, FIRST_WORDS, SECOND_WORDS, NAME_PREFIX };
