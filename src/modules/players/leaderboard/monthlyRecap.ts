import { easternDayAndHour, easternMidnight } from "../../../shared/time/eastern.js";
import type { Client, MessageCreateOptions } from "discord.js";
import { escapeMarkdown } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import type { MonthlyRecapConfig } from "../../../infrastructure/config/monthlyRecap.js";
import type { DungeonBaseline, MonthlyBaseline, MonthlyBoards, MonthlyLeaderboardStorage } from "../../../infrastructure/database/leaderboards/MonthlyLeaderboardRepository.js";
import { DISCORD_LIMITS, truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { dungeonName, formatDuration, getDungeonSnapshot } from "./dungeonLeaderboard.js";
import { formatHours, getPlaytimeSnapshot } from "./playtimeLeaderboard.js";
import { getPvpSnapshot } from "./pvpLeaderboard.js";
import { compareBalances, formatSolari, getSolariSnapshot } from "./solariLeaderboard.js";

/**
 * Monthly leaderboard recap (#59).
 *
 * The Console only reports all-time totals, so the bot keeps one snapshot of every board per month
 * (`bot_monthly_leaderboards`), taken on its first check of the month. Last month's recap is the difference between
 * last month's snapshot and this month's: it is posted once, as soon as this month's snapshot exists, in
 * `MONTHLY_RECAP_CHANNEL_ID`. Months are UTC calendar months.
 *
 * - Solaris, PvP and playtime: the top three at the end of the month, and the three who gained the most during it
 *   (with how many places they climbed).
 * - Dungeons: records beaten during the month and the number of runs.
 *
 * Solaris climbers only count characters present in both snapshots: a balance that could not be read at the start of
 * the month would otherwise count in full as a gain. Playtime and PvP count a character that is new this month from
 * zero, which is what it really started at.
 *
 * The post is recorded twice: `posted_at` on the month's row, and a marker line on the post itself, read back from the
 * channel, so a crash between the send and the database write does not post it again.
 */

const CHECK_MS = 15 * 60_000;
const HISTORY_LIMIT = 50;
/** How long into a month a board that cannot be read may hold up the month's snapshot before it is taken without it. */
const SNAPSHOT_GRACE_MS = 6 * 60 * 60_000;
/** Places shown per list. */
const TOP = 3;
const MAX_RECORDS = 3;
const MAX_NAME_LENGTH = 32;
const MEDALS = ["🥇", "🥈", "🥉"];
const MAX_SAVED_ENTRIES = 5_000;
const logger = createLogger("PLAYERS");

type Board = keyof MonthlyBoards;
const BOARDS: Board[] = ["solaris", "pvp", "playtime", "dungeons"];

/** `YYYY-MM` of a time, in New York time. */
function monthKey(at: number): string {
  return easternDayAndHour(at).day.slice(0, 7);
}

/** The month before a `YYYY-MM` key. */
function previousMonth(month: string): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
}

/** 12:00 AM Eastern Time on the first of a `YYYY-MM` month, in milliseconds. */
function monthStart(month: string): number {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return easternMidnight(year, number, 1);
}

/** "December 2026". */
function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(monthStart(month)));
}

/** The marker on a posted recap's last line; read back from the channel so a recap is never posted twice. */
const recapMarker = (month: string): string => `-# Monthly leaderboard recap · ${month}`;

const formatName = (name: string): string => escapeMarkdown(truncateDiscordText(name.replace(/\p{Cc}/gu, " "), MAX_NAME_LENGTH, "…"));
const plural = (value: number, one: string, many: string): string => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

/** Places climbed, as " (up 4 places)", or "" when the character did not move up or was not ranked at the start. */
function climbText(startRank: number | undefined, endRank: number): string {
  if (startRank === undefined || startRank <= endRank) return "";
  const places = startRank - endRank;
  return ` (up ${plural(places, "place", "places")})`;
}

/** Ranks (1-based) of keys in the order given. */
function ranksOf(keys: string[]): Map<string, number> {
  return new Map(keys.map((key, index) => [key, index + 1]));
}

interface Climber {
  name: string;
  gain: string;
  climb: string;
}

function solarisSection(start: NonNullable<MonthlyBoards["solaris"]>, end: NonNullable<MonthlyBoards["solaris"]>): string[] {
  const order = (board: typeof start): string[] => Object.keys(board).sort((a, b) => compareBalances(board[a]!.balance, board[b]!.balance) || board[a]!.name.localeCompare(board[b]!.name));
  const endOrder = order(end);
  if (!endOrder.length) return [];
  const startRanks = ranksOf(order(start));
  const endRanks = ranksOf(endOrder);
  const gains = endOrder
    .filter((id) => start[id])
    .map((id) => ({ id, gain: BigInt(end[id]!.balance) - BigInt(start[id]!.balance) }))
    .filter((entry) => entry.gain > 0n)
    .sort((a, b) => (b.gain > a.gain ? 1 : b.gain < a.gain ? -1 : 0))
    .slice(0, TOP);
  const climbers: Climber[] = gains.map(({ id, gain }) => ({ name: end[id]!.name, gain: `+${formatSolari(gain.toString())} Solari`, climb: climbText(startRanks.get(id), endRanks.get(id)!) }));
  return section(
    "### Solaris",
    endOrder.slice(0, TOP).map((id) => `${formatName(end[id]!.name)} — **${formatSolari(end[id]!.balance)}** Solari`),
    climbers,
  );
}

function playtimeSection(start: NonNullable<MonthlyBoards["playtime"]>, end: NonNullable<MonthlyBoards["playtime"]>): string[] {
  const order = (board: typeof start): string[] => Object.keys(board).sort((a, b) => board[b]!.seconds - board[a]!.seconds || board[a]!.name.localeCompare(board[b]!.name));
  const endOrder = order(end);
  if (!endOrder.length) return [];
  const startRanks = ranksOf(order(start));
  const endRanks = ranksOf(endOrder);
  const climbers = endOrder
    .map((id) => ({ id, gain: end[id]!.seconds - (start[id]?.seconds ?? 0) }))
    .filter((entry) => entry.gain >= 60)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, TOP)
    .map(({ id, gain }) => ({ name: end[id]!.name, gain: `${formatHours(gain)} played`, climb: climbText(startRanks.get(id), endRanks.get(id)!) }));
  return section(
    "### Playtime",
    endOrder.slice(0, TOP).map((id) => `${formatName(end[id]!.name)} — **${formatHours(end[id]!.seconds)}**`),
    climbers,
  );
}

function pvpSection(start: NonNullable<MonthlyBoards["pvp"]>, end: NonNullable<MonthlyBoards["pvp"]>): string[] {
  // Same order as `/leaderboard pvp`: most kills, then fewest deaths, then name.
  const order = (board: typeof start): string[] => Object.keys(board).sort((a, b) => board[b]!.kills - board[a]!.kills || board[a]!.deaths - board[b]!.deaths || a.localeCompare(b));
  const endOrder = order(end).filter((name) => end[name]!.kills > 0);
  if (!endOrder.length) return [];
  const startRanks = ranksOf(order(start).filter((name) => start[name]!.kills > 0));
  const endRanks = ranksOf(endOrder);
  const climbers = endOrder
    .map((name) => ({ name, gain: end[name]!.kills - (start[name]?.kills ?? 0) }))
    .filter((entry) => entry.gain > 0)
    .sort((a, b) => b.gain - a.gain || a.name.localeCompare(b.name))
    .slice(0, TOP)
    .map(({ name, gain }) => ({ name, gain: `+${plural(gain, "kill", "kills")}`, climb: climbText(startRanks.get(name), endRanks.get(name)!) }));
  return section(
    "### PvP",
    endOrder.slice(0, TOP).map((name) => `${formatName(name)} — **${plural(end[name]!.kills, "kill", "kills")}**`),
    climbers,
  );
}

function dungeonSection(start: NonNullable<MonthlyBoards["dungeons"]>, end: NonNullable<MonthlyBoards["dungeons"]>): string[] {
  const beaten: Array<{ key: string; record: DungeonBaseline }> = [];
  let runs = 0;
  for (const [key, record] of Object.entries(end)) {
    const before = start[key];
    runs += Math.max(0, record.runCount - (before?.runCount ?? 0));
    if (!before || record.durationMs < before.durationMs) beaten.push({ key, record });
  }
  if (!beaten.length && !runs) return [];
  beaten.sort((a, b) => a.key.localeCompare(b.key));
  const lines = ["### Dungeons"];
  if (runs) lines.push(`Dungeon runs this month: **${runs.toLocaleString("en-US")}**`);
  if (beaten.length) {
    lines.push("**New records**");
    for (const { key, record } of beaten.slice(0, MAX_RECORDS)) {
      const [dungeonId = key, difficulty = "?"] = key.split(":");
      const party = record.party.map(formatName).join(", ") || "—";
      lines.push(`${escapeMarkdown(dungeonName(dungeonId))} · Difficulty ${difficulty} — **${formatDuration(record.durationMs)}** by ${party}`);
    }
    if (beaten.length > MAX_RECORDS) lines.push(`-# and ${plural(beaten.length - MAX_RECORDS, "more record", "more records")}`);
  }
  return lines;
}

/** A board's section: heading, top players and biggest climbers (the climbers block is left out when nobody gained). */
function section(heading: string, top: string[], climbers: Climber[]): string[] {
  const lines = [heading, "**Top players**", ...top.map((line, index) => `${MEDALS[index]} ${line}`)];
  if (climbers.length) lines.push("**Biggest climbers**", ...climbers.map((entry) => `${formatName(entry.name)} — ${entry.gain}${entry.climb}`));
  return lines;
}

/** Links to the dashboard's boards, when `DASHBOARD_URL` is a plain HTTPS origin; else null. */
function dashboardBoardLinks(dashboardUrl: string | undefined): string | null {
  try {
    const url = new URL(dashboardUrl?.trim() ?? "");
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const link = (label: string, path: string): string => `[${label}](${new URL(path, url.origin).toString()})`;
    return `Full boards on the dashboard: ${link("Solaris", "/solaris")} · ${link("PvP", "/pvp")} · ${link("Playtime", "/playtime")} · ${link("Dungeons", "/dungeons")}`;
  } catch {
    return null;
  }
}

/**
 * The recap post for `month`, from that month's snapshot (`start`) and the next month's (`end`), or null when no board
 * has anything to show. Always under Discord's 2,000-character message limit, with the marker kept as the last line.
 */
function buildMonthlyRecap(month: string, start: MonthlyBaseline, end: MonthlyBaseline, dashboardUrl: string | undefined): string | null {
  const sections: string[][] = [];
  for (const board of BOARDS) {
    const from = start.boards[board];
    const to = end.boards[board];
    if (!from || !to) continue;
    const lines =
      board === "solaris" ? solarisSection(from as NonNullable<MonthlyBoards["solaris"]>, to as NonNullable<MonthlyBoards["solaris"]>)
      : board === "pvp" ? pvpSection(from as NonNullable<MonthlyBoards["pvp"]>, to as NonNullable<MonthlyBoards["pvp"]>)
      : board === "playtime" ? playtimeSection(from as NonNullable<MonthlyBoards["playtime"]>, to as NonNullable<MonthlyBoards["playtime"]>)
      : dungeonSection(from as NonNullable<MonthlyBoards["dungeons"]>, to as NonNullable<MonthlyBoards["dungeons"]>);
    if (lines.length) sections.push(lines);
  }
  if (!sections.length) return null;
  const from = Math.floor(start.takenAt.getTime() / 1000);
  const to = Math.floor(end.takenAt.getTime() / 1000);
  const head = [`## Monthly leaderboard recap: ${monthLabel(month)}`, `-# Counted from <t:${from}:D> to <t:${to}:D>`];
  const tail = [dashboardBoardLinks(dashboardUrl) ?? "See the full boards with `/leaderboard`.", recapMarker(month)];
  // Drop whole sections from the end rather than cut one in half, so the marker line always survives.
  const limit = DISCORD_LIMITS.messageContent;
  while (sections.length) {
    const content = [...head, "", sections.map((lines) => lines.join("\n")).join("\n\n"), "", ...tail].join("\n");
    if (content.length <= limit) return content;
    sections.pop();
  }
  return null;
}

/** Reads each live board in the stored snapshot shape; undefined for a board the Console does not offer. */
interface BoardReaders {
  solaris(): Promise<MonthlyBoards["solaris"]>;
  pvp(): Promise<MonthlyBoards["pvp"]>;
  playtime(): Promise<MonthlyBoards["playtime"]>;
  dungeons(): Promise<MonthlyBoards["dungeons"]>;
}

/** Reads every board through the shared leaderboard caches. Throws when a board cannot be read. */
function consoleBoardReaders(api: Parameters<typeof getSolariSnapshot>[0]): BoardReaders {
  return {
    async solaris() {
      const snapshot = await getSolariSnapshot(api);
      return Object.fromEntries(snapshot.entries.slice(0, MAX_SAVED_ENTRIES).map((entry) => [entry.id, { name: entry.name, balance: entry.balance }]));
    },
    async pvp() {
      const snapshot = await getPvpSnapshot(api);
      if (!snapshot.supported) return undefined;
      return Object.fromEntries(snapshot.entries.slice(0, MAX_SAVED_ENTRIES).map((entry) => [entry.name, { kills: entry.kills, deaths: entry.deaths }]));
    },
    async playtime() {
      const snapshot = await getPlaytimeSnapshot(api);
      return Object.fromEntries(snapshot.entries.slice(0, MAX_SAVED_ENTRIES).map((entry) => [entry.id, { name: entry.name, seconds: entry.seconds }]));
    },
    async dungeons() {
      const snapshot = await getDungeonSnapshot(api);
      if (!snapshot.supported) return undefined;
      return Object.fromEntries(snapshot.records.map((record) => [`${record.dungeonId}:${record.difficulty}`, { durationMs: record.durationMs, runCount: record.runCount, party: record.party.slice(0, 16) }]));
    },
  };
}

interface RecapChannel {
  send(options: MessageCreateOptions): Promise<unknown>;
  /** The bot's own recent message texts, newest first. */
  recentOwnMessages(): Promise<string[]>;
}

interface MonthlyRecapDeps {
  storage: MonthlyLeaderboardStorage;
  boards: BoardReaders;
  channel(): Promise<RecapChannel>;
  dashboardUrl: string | undefined;
  now?: () => number;
}

interface RecapLog {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

/**
 * Reads every board for the snapshot. A board that fails holds up the snapshot (null) for the first
 * `SNAPSHOT_GRACE_MS` of the month so a short Console outage on the 1st does not lose it; after that the snapshot is
 * taken without the failed boards, and their section is left out of both recaps that use this snapshot.
 */
async function readBoards(boards: BoardReaders, month: string, now: number, log: RecapLog): Promise<MonthlyBoards | null> {
  const result: MonthlyBoards = {};
  const failed: Board[] = [];
  for (const board of BOARDS) {
    try {
      const value = await boards[board]();
      if (value) (result as Record<Board, unknown>)[board] = value;
    } catch (error: unknown) {
      failed.push(board);
      log.warn(`Unable to read the ${board} board for the monthly snapshot.`, error);
    }
  }
  if (!failed.length) return result;
  if (now - monthStart(month) < SNAPSHOT_GRACE_MS) return null;
  log.warn(`Taking the ${month} monthly snapshot without the ${failed.join(", ")} board(s).`);
  return result;
}

/**
 * One check: takes this month's snapshot if it is missing, then posts last month's recap if both snapshots exist and
 * it has not been posted. Returns what it did, for tests and logs.
 */
async function runMonthlyRecap(deps: MonthlyRecapDeps, log: RecapLog): Promise<{ snapshot: boolean; posted: boolean }> {
  const now = (deps.now ?? Date.now)();
  const month = monthKey(now);
  let current = await deps.storage.get(month);
  let snapshot = false;
  if (!current) {
    const boards = await readBoards(deps.boards, month, now, log);
    if (!boards) return { snapshot: false, posted: false };
    snapshot = await deps.storage.save(month, boards, new Date(now));
    current = await deps.storage.get(month);
    if (!current) return { snapshot, posted: false };
    await deps.storage.pruneBefore(previousMonth(month));
  }
  const last = previousMonth(month);
  const start = await deps.storage.get(last);
  if (!start || start.postedAt) return { snapshot, posted: false };
  const content = buildMonthlyRecap(last, start, current, deps.dashboardUrl);
  if (!content) {
    // Nothing moved: record it as handled so the check stops looking at last month.
    await deps.storage.markPosted(last, new Date(now));
    return { snapshot, posted: false };
  }
  const channel = await deps.channel();
  const marker = recapMarker(last);
  if (!(await channel.recentOwnMessages()).some((text) => text.includes(marker))) {
    await channel.send(withTranslateButton<MessageCreateOptions>({ content, allowedMentions: { parse: [] } }));
    log.info(`Posted the ${monthLabel(last)} leaderboard recap.`);
  }
  await deps.storage.markPosted(last, new Date(now));
  return { snapshot, posted: true };
}

/** Discord side of the recap channel: the configured channel and the bot's own recent posts in it. */
function discordRecapChannel(client: Client, channelId: string): () => Promise<RecapChannel> {
  return async () => {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isSendable() || !("messages" in channel)) throw new Error(`Monthly recap channel ${channelId} is not sendable.`);
    return {
      send: (options) => channel.send(options),
      async recentOwnMessages() {
        const messages = await channel.messages.fetch({ limit: HISTORY_LIMIT });
        return [...messages.values()].filter((message) => message.author.id === client.user?.id).map((message) => message.content);
      },
    };
  };
}

/** Starts the 15-minute check on the primary shard; returns the timer, or undefined while the recap is off. */
function startMonthlyRecaps(client: Client, config: MonthlyRecapConfig | null, storage: MonthlyLeaderboardStorage | undefined): NodeJS.Timeout | undefined {
  if (!config || !isPrimaryShard()) return;
  if (!storage) {
    logger.warn("Monthly leaderboard recaps are off: they need DATABASE_URL.");
    return;
  }
  const deps: MonthlyRecapDeps = { storage, boards: consoleBoardReaders(client.duneApi), channel: discordRecapChannel(client, config.channelId), dashboardUrl: process.env.DASHBOARD_URL };
  const log: RecapLog = { info: (message) => logger.info(message), warn: (message, error) => logger.warn(message, error) };
  let busy = false;
  const tick = (): void => {
    if (busy || !client.user) return;
    busy = true;
    // Dev note: like the spice, Solari flows; we just measure it once a month and pretend it was planned.
    void runMonthlyRecap(deps, log)
      .catch((error: unknown) => logger.warn("Unable to run the monthly leaderboard recap; will retry.", error))
      .finally(() => {
        busy = false;
      });
  };
  tick();
  const timer = setInterval(tick, CHECK_MS);
  timer.unref?.();
  return timer;
}

export { buildMonthlyRecap, consoleBoardReaders, dashboardBoardLinks, monthKey, monthLabel, monthStart, previousMonth, readBoards, recapMarker, runMonthlyRecap, startMonthlyRecaps };
export type { BoardReaders, MonthlyRecapDeps, RecapChannel };
