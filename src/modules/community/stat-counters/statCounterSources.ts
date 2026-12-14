import { GatewayIntentBits, type Client, type Guild } from "discord.js";

import type { StatCounterKey } from "../../../infrastructure/config/statCounters.js";
import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { fetchOnlinePlayerCount } from "../../players/activity/playerActivity.js";
import { loadStormTimeline } from "../../world/storms/stormAnnouncement.js";
import type { StormTimeline } from "../../world/storms/stormTimeline.js";
import { serverStateFromOverall, type PresenceCounts, type ServerState, type StatValues } from "./statCounterNames.js";

/**
 * Where each counter's number comes from. Every source is read on its own, so one that fails (the Console is down,
 * the database is busy) leaves only its own counters on their last name. Only the sources the configured counters
 * need are read.
 *
 * - status: the Console's `GET /api/server/status` summary (`data.summary.overall`, READY means online).
 * - players: the Console's online player list, counted the same way as the live player list.
 * - members, goal, online: the server's member list with bots left out (the bot's Server Members intent), falling
 *   back to Discord's approximate counts. With the presence intent (`DISCORD_PRESENCE_INTENT`) online is split into
 *   online, idle, do not disturb and offline members, again without bots.
 * - messages: the bot's message archive (needs DATABASE_URL), members' messages over the last 7 days.
 * - boosts: the server's boost count.
 * - storm: the next Coriolis storm, read exactly like /storm (the Console's cycle boundary, else
 *   `STORM_FALLBACK_SCHEDULE`).
 */
type DuneCaller = Pick<DuneApi, "call">;

interface StatSources {
  duneApi?: DuneCaller;
  countMessages?: (guildId: string, days: number) => Promise<number>;
  fetchGuild: (guildId: string) => Promise<Pick<Guild, "memberCount" | "approximateMemberCount" | "approximatePresenceCount" | "premiumSubscriptionCount">>;
  /** Members without bots, and their statuses when presences are known. Left out, the approximate counts are used. */
  countMembers?: (guildId: string) => Promise<MemberCount>;
  /** The storm timeline /storm shows; left out, the storm counter keeps its last name. */
  loadStorm?: () => Promise<StormTimeline>;
}

interface MemberCount {
  humans: number;
  presence: PresenceCounts | null;
}

/** One member for counting: whether it is a bot, and its status (null when unknown). */
interface RosterEntry {
  bot: boolean;
  status: string | null;
}

type SourceName = "status" | "players" | "guild" | "messages" | "storm";

const SOURCE_OF: Record<StatCounterKey, SourceName | null> = {
  time: null,
  status: "status",
  players: "players",
  members: "guild",
  goal: "guild",
  online: "guild",
  messages: "messages",
  boosts: "guild",
  storm: "storm",
};

const MESSAGE_DAYS = 7;

/** Counts the members that are not bots; with `withPresence` also sorts them by status. */
function countRoster(entries: Iterable<RosterEntry>, withPresence: boolean): MemberCount {
  let humans = 0;
  const presence: PresenceCounts = { online: 0, idle: 0, dnd: 0, offline: 0 };
  for (const entry of entries) {
    if (entry.bot) continue;
    humans += 1;
    if (entry.status === "online" || entry.status === "idle" || entry.status === "dnd") presence[entry.status] += 1;
    else presence.offline += 1;
  }
  return { humans, presence: withPresence ? presence : null };
}

/** How long a full member list download may take before the check gives up (Discord streams it in chunks). */
const MEMBER_FETCH_TIMEOUT_MS = 60_000;

async function countClientMembers(client: Client, guildId: string): Promise<MemberCount> {
  const withPresence = client.options.intents.has(GatewayIntentBits.GuildPresences);
  const guild = await client.guilds.fetch(guildId);
  // The Server Members intent keeps the list current through join and leave events, so the full list is only
  // downloaded when the cache is short (first check after a start, or after a missed event).
  if (guild.members.cache.size < guild.memberCount) await guild.members.fetch({ withPresences: withPresence, time: MEMBER_FETCH_TIMEOUT_MS });
  return countRoster(
    guild.members.cache.map((member) => ({ bot: member.user.bot, status: guild.presences.cache.get(member.id)?.status ?? null })),
    withPresence,
  );
}

function sourcesFromClient(client: Client): StatSources {
  return {
    duneApi: client.duneApi,
    countMessages: client.messageArchive ? (guildId, days) => client.messageArchive!.countMemberMessages(guildId, days) : undefined,
    // withCounts returns Discord's member and online counts; force skips the cache so the counts are fresh.
    fetchGuild: (guildId) => client.guilds.fetch({ guild: guildId, withCounts: true, force: true }),
    countMembers: client.options.intents.has(GatewayIntentBits.GuildMembers) ? (guildId) => countClientMembers(client, guildId) : undefined,
    loadStorm: () => loadStormTimeline(client),
  };
}

/** Reads `data.summary.overall`, falling back to the legacy "Overall:" line of the command output. */
function parseServerState(response: unknown): ServerState {
  if (isRecord(response)) {
    const data = response.data;
    if (isRecord(data) && isRecord(data.summary) && typeof data.summary.overall === "string") return serverStateFromOverall(data.summary.overall);
    if (typeof response.stdout === "string") return serverStateFromOverall(/Overall:\s+(.+)/.exec(response.stdout)?.[1]);
  }
  return "unknown";
}

function nonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

interface ReadResult {
  /** New values; a field left undefined was not read (or failed) and keeps its last value. */
  values: Partial<StatValues>;
  failures: Array<{ source: SourceName; error: unknown }>;
}

/** Reads the sources the counters need. A source that fails is reported and its fields are left out. */
async function readStatValues(sources: StatSources, counters: readonly StatCounterKey[], guildId: string): Promise<ReadResult> {
  const needed = new Set(counters.map((key) => SOURCE_OF[key]).filter((source): source is SourceName => source !== null));
  const values: Partial<StatValues> = {};
  const failures: ReadResult["failures"] = [];
  const read = async (source: SourceName, task: () => Promise<void>): Promise<void> => {
    if (!needed.has(source)) return;
    try {
      await task();
    } catch (error: unknown) {
      failures.push({ source, error });
    }
  };
  await Promise.all([
    read("status", async () => {
      if (!sources.duneApi) throw new Error("The game console is not set up.");
      values.serverState = parseServerState(await sources.duneApi.call("GET", "/api/server/status", { query: { raw: 0 }, cacheTtlMs: 15_000 }));
    }),
    read("players", async () => {
      if (!sources.duneApi) throw new Error("The game console is not set up.");
      values.playersOnline = await fetchOnlinePlayerCount(sources.duneApi);
    }),
    read("guild", async () => {
      const guild = await sources.fetchGuild(guildId);
      const counted = sources.countMembers ? await sources.countMembers(guildId) : null;
      values.members = counted ? counted.humans : nonNegative(guild.approximateMemberCount) ?? nonNegative(guild.memberCount);
      values.membersOnline = counted?.presence ? counted.presence.online + counted.presence.idle + counted.presence.dnd : nonNegative(guild.approximatePresenceCount);
      values.presence = counted?.presence ?? null;
      values.boosts = nonNegative(guild.premiumSubscriptionCount) ?? 0;
    }),
    read("storm", async () => {
      if (!sources.loadStorm) throw new Error("The storm counter cannot read the storm schedule.");
      values.storm = await sources.loadStorm();
    }),
    read("messages", async () => {
      if (!sources.countMessages) throw new Error("The message counter needs DATABASE_URL (the message archive).");
      values.messages7d = await sources.countMessages(guildId, MESSAGE_DAYS);
    }),
  ]);
  return { values, failures };
}

export { countRoster, parseServerState, readStatValues, sourcesFromClient };
export type { MemberCount, ReadResult, RosterEntry, SourceName, StatSources };
