import { ChannelType, PermissionFlagsBits, type CategoryChannel, type Client, type Guild, type OverwriteResolvable, type VoiceChannel } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { readStatCountersConfig, STAT_COUNTER_KEYS, type StatCounterKey, type StatCountersConfig } from "../../../infrastructure/config/statCounters.js";
import type { PanelStorage } from "../../../infrastructure/database/panels/PanelRepository.js";
import { resolveLanguage } from "../../../shared/i18n/languages.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { statCounterName, type StatValues } from "./statCounterNames.js";
import { readStatValues, sourcesFromClient, type SourceName, type StatSources } from "./statCounterSources.js";

/**
 * Stat counter channels: a category of locked voice channels whose names show live numbers. The bot creates the
 * category (or uses `STAT_COUNTERS_CATEGORY_ID`) and one voice channel per counter in `STAT_COUNTERS`, denies Connect
 * to @everyone so nobody can join them, and renames them every `STAT_COUNTERS_REFRESH_MINUTES` (default 5).
 *
 * Discord lets a bot rename a channel only twice every 10 minutes, so each channel is renamed only when its name
 * changed and at most once every 5 minutes; a change inside that gap waits for the next check, which writes the
 * newest number. Each channel has its own busy guard, so a rename held back by Discord never queues another one.
 *
 * The channel IDs are kept in the shared persistent-panel table (one row per Discord server, key `stat-counters`,
 * the category ID as its message ID and the counter channel IDs as JSON in its render key), under its advisory lock,
 * so a restart reuses the same channels. A channel is created again only when Discord says it is gone (error 10003);
 * database, permission or network failures never create duplicates. Only shard 0 runs it.
 */
const STORAGE_KEY = "stat-counters";
const MIN_RENAME_GAP_MS = 5 * 60_000;
/** Console status reads that must fail in a row before the status channel says "unknown". */
const STATUS_FAILURES_BEFORE_UNKNOWN = 2;
const logger = createLogger("COMMUNITY");

type ChannelMap = Partial<Record<StatCounterKey, string>>;
type RenameOutcome = "renamed" | "unchanged" | "waiting" | "busy";

interface Layout {
  category: CategoryChannel;
  channels: Partial<Record<StatCounterKey, VoiceChannel>>;
}

interface StatCounterDeps {
  sources?: StatSources;
  storage?: PanelStorage;
}

interface TickResult {
  /** Settles when every rename started by this check has finished; the check itself does not wait for them. */
  renames: Promise<Array<PromiseSettledResult<RenameOutcome>>>;
  failures: Array<{ source: SourceName; error: unknown }>;
}

function unknownChannel(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 10003;
}

const SNOWFLAKE = /^\d{17,20}$/;

/** The stored counter channel IDs; anything that isn't a known counter with a Discord ID is dropped. */
function parseChannelMap(raw: string | null): ChannelMap {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    const channels = typeof parsed === "object" && parsed !== null && "channels" in parsed ? parsed.channels : null;
    if (typeof channels !== "object" || channels === null) return {};
    const map: ChannelMap = {};
    for (const key of STAT_COUNTER_KEYS) {
      const id = (channels as Record<string, unknown>)[key];
      if (typeof id === "string" && SNOWFLAKE.test(id)) map[key] = id;
    }
    return map;
  } catch {
    return {};
  }
}

function serializeChannelMap(channels: ChannelMap): string {
  return JSON.stringify({ version: 1, channels });
}

/** @everyone may see the counters but not join them; the bot keeps what it needs to rename them. */
function lockedOverwrites(guild: Guild, botId: string): OverwriteResolvable[] {
  return [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] },
    { id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
  ];
}

/** The channel with `id`, or null when Discord says it no longer exists. Any other failure is thrown. */
async function fetchExisting(client: Client, id: string | null | undefined): Promise<unknown> {
  if (!id) return null;
  try {
    return await client.channels.fetch(id, { force: false });
  } catch (error: unknown) {
    if (unknownChannel(error)) return null;
    throw error;
  }
}

function isCategoryIn(channel: unknown, guildId: string): channel is CategoryChannel {
  return typeof channel === "object" && channel !== null && "type" in channel && channel.type === ChannelType.GuildCategory
    && "guildId" in channel && channel.guildId === guildId;
}

function isVoiceIn(channel: unknown, guildId: string): channel is VoiceChannel {
  return typeof channel === "object" && channel !== null && "type" in channel && channel.type === ChannelType.GuildVoice
    && "guildId" in channel && channel.guildId === guildId;
}

/**
 * Finds or creates the category and one locked voice channel per counter, under the storage lock. Returns null when
 * another process holds the lock this time. `initialNames` names new channels, so they appear with their number.
 */
async function ensureLayout(client: Client, storage: PanelStorage, config: StatCountersConfig, initialNames: Partial<Record<StatCounterKey, string>>): Promise<Layout | null> {
  const botId = client.user?.id;
  if (!botId) throw new Error("Discord is not ready yet.");
  const guild = await client.guilds.fetch(config.guildId);
  let layout: Layout | null = null;
  await storage.withPanel(config.guildId, STORAGE_KEY, async (session) => {
    const stored = await session.get();
    const channels = parseChannelMap(stored?.renderKey ?? null);
    const overwrites = lockedOverwrites(guild, botId);
    let changed = false;

    const categoryId = config.categoryId ?? stored?.messageId ?? null;
    const found = await fetchExisting(client, categoryId);
    if (found && !isCategoryIn(found, config.guildId)) throw new Error(`Stat counter category ${categoryId} is not a category in this Discord server.`);
    let category = found as CategoryChannel | null;
    let newCategory = false;
    if (!category) {
      if (config.categoryId) throw new Error(`STAT_COUNTERS_CATEGORY_ID ${config.categoryId} no longer exists.`);
      category = await guild.channels.create({ name: config.categoryName, type: ChannelType.GuildCategory, position: 0, permissionOverwrites: overwrites, reason: "Stat counter channels" });
      newCategory = true;
      changed = true;
    }
    if (stored?.messageId !== category.id) changed = true;

    const voiceChannels: Layout["channels"] = {};
    for (const key of config.counters) {
      const existing = await fetchExisting(client, channels[key]);
      if (existing && !isVoiceIn(existing, config.guildId)) throw new Error(`Stat counter channel ${channels[key]} for ${key} is not a voice channel in this Discord server.`);
      let channel = existing as VoiceChannel | null;
      if (!channel) {
        // Dev note: A fresh signpost in the deep desert. Nobody may sit in it, everybody may read it.
        channel = await guild.channels.create({ name: initialNames[key] ?? `📊 ${key}`, type: ChannelType.GuildVoice, parent: category.id, permissionOverwrites: overwrites, reason: "Stat counter channels" });
        channels[key] = channel.id;
        changed = true;
      } else if (newCategory && channel.parentId !== category.id) {
        // The old category was deleted; bring the surviving counters into the new one.
        channel = await channel.setParent(category.id, { lockPermissions: true, reason: "Stat counter channels" });
      }
      voiceChannels[key] = channel;
    }
    if (changed) await session.save(category.id, serializeChannelMap(channels));
    layout = { category, channels: voiceChannels };
  });
  return layout;
}

/** One rename guard per channel: only when the name changed, at most once per gap, never two at once. */
function createRenamer(): (key: StatCounterKey, channel: VoiceChannel, name: string, now: number) => Promise<RenameOutcome> {
  const busy = new Set<StatCounterKey>();
  const lastRenameAt = new Map<StatCounterKey, number>();
  return async (key, channel, name, now) => {
    if (channel.name === name) return "unchanged";
    if (busy.has(key)) return "busy";
    if (now - (lastRenameAt.get(key) ?? Number.NEGATIVE_INFINITY) < MIN_RENAME_GAP_MS) return "waiting";
    busy.add(key);
    // Counted before the call, so a slow or failed rename still respects the gap.
    lastRenameAt.set(key, now);
    try {
      await channel.setName(name, "Stat counter update");
      return "renamed";
    } finally {
      busy.delete(key);
    }
  };
}

const EMPTY_VALUES: StatValues = { serverState: null, playersOnline: null, members: null, membersOnline: null, presence: null, messages7d: null, boosts: null, storm: null };

/** One check: read the numbers, make sure the channels exist, then start the renames that are due. */
function createStatCounterTick(client: Client, config: StatCountersConfig, deps: StatCounterDeps = {}): (now?: number) => Promise<TickResult | null> {
  let busy = false;
  let statusFailures = 0;
  const values: StatValues = { ...EMPTY_VALUES };
  const rename = createRenamer();
  return async (now = Date.now()) => {
    const storage = deps.storage ?? client.panelStorage;
    if (busy || !client.user || !isPrimaryShard()) return null;
    if (!storage) throw new Error("Stat counter channels need DATABASE_URL; they are paused so no duplicate channels are made.");
    busy = true;
    try {
      const read = await readStatValues(deps.sources ?? sourcesFromClient(client), config.counters, config.guildId);
      Object.assign(values, read.values);
      if (read.failures.some((failure) => failure.source === "status")) {
        statusFailures++;
        if (statusFailures >= STATUS_FAILURES_BEFORE_UNKNOWN) values.serverState = "unknown";
      } else if (config.counters.includes("status")) {
        statusFailures = 0;
      }

      const guild = await client.guilds.fetch(config.guildId);
      const options = { language: resolveLanguage(guild.preferredLocale), timeZone: config.timeZone, maxPlayers: config.maxPlayers, memberGoal: config.memberGoal, now };
      const names: Partial<Record<StatCounterKey, string>> = {};
      for (const key of config.counters) {
        const name = statCounterName(key, values, options);
        if (name) names[key] = name;
      }

      const layout = await ensureLayout(client, storage, config, names);
      if (!layout) return { renames: Promise.resolve([]), failures: read.failures };
      const started: Array<Promise<RenameOutcome>> = [];
      // The live player count renames its own channel; renaming it here too makes the two take turns.
      const countChannelId = process.env.PLAYER_COUNT_CHANNEL_ID?.trim();
      for (const key of config.counters) {
        const channel = layout.channels[key];
        const name = names[key];
        if (channel && name && channel.id !== countChannelId) started.push(rename(key, channel, name, now));
      }
      return { renames: Promise.allSettled(started), failures: read.failures };
    } finally {
      busy = false;
    }
  };
}

/** The config, or null with a logged warning when a setting is wrong, so a typo never stops the bot. */
function safeStatCountersConfig(env: NodeJS.ProcessEnv = process.env): StatCountersConfig | null {
  try {
    return readStatCountersConfig(env);
  } catch (error: unknown) {
    logger.warn(`The stat counter channels are off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Counters whose source this bot doesn't have are dropped with one warning, instead of failing every check. */
function usableConfig(client: Client, config: StatCountersConfig): StatCountersConfig | null {
  let counters = config.counters;
  if (!client.messageArchive && counters.includes("messages")) {
    logger.warn("The messages stat counter needs DATABASE_URL (the message archive); it is left out.");
    counters = counters.filter((key) => key !== "messages");
  }
  if (!client.duneApi && counters.some((key) => key === "status" || key === "players")) {
    logger.warn("The status and players stat counters need the game console (CONSOLE_URL); they are left out.");
    counters = counters.filter((key) => key !== "status" && key !== "players");
  }
  return counters.length > 0 ? { ...config, counters } : null;
}

function startStatCounters(client: Client): NodeJS.Timeout | undefined {
  const loaded = safeStatCountersConfig();
  if (!loaded || !isPrimaryShard()) return;
  if (!client.panelStorage) {
    logger.warn("The stat counter channels need DATABASE_URL to remember their channels; they are off.");
    return;
  }
  const config = usableConfig(client, loaded);
  if (!config) return;
  const tick = createStatCounterTick(client, config);
  let failing = false;
  let renameFailing = false;
  const failingSources = new Set<SourceName>();
  const run = (): void => {
    void tick().then((result) => {
      if (failing) logger.info("The stat counter channels are updating again.");
      failing = false;
      if (!result) return;
      const failed = new Set(result.failures.map((failure) => failure.source));
      for (const failure of result.failures) {
        // One warning per source per outage; the Console client already logs each failed read at debug level.
        if (!failingSources.has(failure.source)) logger.warn(`Unable to read the ${failure.source} numbers for the stat counter channels; they keep their last names.`, failure.error);
      }
      for (const source of failingSources) if (!failed.has(source)) logger.info(`The ${source} numbers for the stat counter channels are back.`);
      failingSources.clear();
      for (const source of failed) failingSources.add(source);
      void result.renames.then((outcomes) => {
        const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
        if (rejected && !renameFailing) logger.warn("Unable to rename a stat counter channel; will retry. Check that the bot has Manage Channels there.", rejected.reason);
        if (!rejected && renameFailing) logger.info("The stat counter channels are renaming again.");
        renameFailing = Boolean(rejected);
      });
    }, (error: unknown) => {
      if (!failing) logger.warn("Unable to update the stat counter channels; will retry. Check that the bot has Manage Channels in the server.", error);
      failing = true;
    });
  };
  run();
  const timer = setInterval(run, config.refreshMinutes * 60_000);
  timer.unref?.();
  return timer;
}

export { createStatCounterTick, ensureLayout, MIN_RENAME_GAP_MS, parseChannelMap, serializeChannelMap, startStatCounters, usableConfig };
export type { TickResult };
