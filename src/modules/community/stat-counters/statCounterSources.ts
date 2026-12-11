import type { Client, Guild } from "discord.js";

import type { StatCounterKey } from "../../../infrastructure/config/statCounters";
import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi";
import { isRecord } from "../../../shared/validation/isRecord";
import { fetchOnlinePlayerCount } from "../../players/activity/playerActivity";
import { serverStateFromOverall, type ServerState, type StatValues } from "./statCounterNames";

/**
 * Where each counter's number comes from. Every source is read on its own, so one that fails (the Console is down,
 * the database is busy) leaves only its own counters on their last name. Only the sources the configured counters
 * need are read.
 *
 * - status: the Console's `GET /api/server/status` summary (`data.summary.overall`, READY means online).
 * - players: the Console's online player list, counted the same way as the live player list.
 * - members, goal, online: Discord's member and online counts for the server (no privileged presence intent needed).
 * - messages: the bot's message archive (needs DATABASE_URL), members' messages over the last 7 days.
 * - boosts: the server's boost count.
 */
type DuneCaller = Pick<DuneApi, "call">;

interface StatSources {
  duneApi?: DuneCaller;
  countMessages?: (guildId: string, days: number) => Promise<number>;
  fetchGuild: (guildId: string) => Promise<Pick<Guild, "memberCount" | "approximateMemberCount" | "approximatePresenceCount" | "premiumSubscriptionCount">>;
}

type SourceName = "status" | "players" | "guild" | "messages";

const SOURCE_OF: Record<StatCounterKey, SourceName | null> = {
  time: null,
  status: "status",
  players: "players",
  members: "guild",
  goal: "guild",
  online: "guild",
  messages: "messages",
  boosts: "guild",
};

const MESSAGE_DAYS = 7;

function sourcesFromClient(client: Client): StatSources {
  return {
    duneApi: client.duneApi,
    countMessages: client.messageArchive ? (guildId, days) => client.messageArchive!.countMemberMessages(guildId, days) : undefined,
    // withCounts returns Discord's member and online counts; force skips the cache so the counts are fresh.
    fetchGuild: (guildId) => client.guilds.fetch({ guild: guildId, withCounts: true, force: true }),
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
      values.members = nonNegative(guild.approximateMemberCount) ?? nonNegative(guild.memberCount);
      values.membersOnline = nonNegative(guild.approximatePresenceCount);
      values.boosts = nonNegative(guild.premiumSubscriptionCount) ?? 0;
    }),
    read("messages", async () => {
      if (!sources.countMessages) throw new Error("The message counter needs DATABASE_URL (the message archive).");
      values.messages7d = await sources.countMessages(guildId, MESSAGE_DAYS);
    }),
  ]);
  return { values, failures };
}

export { parseServerState, readStatValues, sourcesFromClient };
export type { ReadResult, SourceName, StatSources };
