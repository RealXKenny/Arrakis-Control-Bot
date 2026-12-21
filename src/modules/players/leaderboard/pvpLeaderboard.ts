import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { formatEntryName } from "./solariLeaderboard.js";

/**
 * PvP ranking for `/leaderboard pvp` and the live PvP post, from the Console's recorded combat history
 * (`GET /api/players/combat`, the same source as the PvP line on `/profile`). Only player kills count: a kill is a
 * death another player caused, and deaths here are deaths to other players only (storms, sandworms and self-inflicted
 * deaths are left out). Characters with no PvP kill or death are not ranked. Controller ids are never shown.
 */
interface PvpEntry {
  name: string;
  kills: number;
  deaths: number;
}

interface PvpSnapshot {
  /** False when this Console does not record combat (yet). */
  supported: boolean;
  entries: PvpEntry[];
  generatedAt: number;
}

type DuneCaller = Pick<DuneApi, "call">;

const CACHE_TTL_MS = 60 * 1_000;
const MAX_ROWS = 5_000;
const MEDALS = ["🥇", "🥈", "🥉"];

const count = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);

/** Ranks the combat leaderboard: most kills, then fewest deaths, then name. */
function parsePvpBoard(response: unknown, now = Date.now()): PvpSnapshot {
  if (!isRecord(response)) throw new Error("Invalid combat history response.");
  if (!Array.isArray(response.leaderboard)) {
    if (response.supported === false) return { supported: false, entries: [], generatedAt: now };
    throw new Error("Invalid combat history response.");
  }
  if (response.supported === false && !response.leaderboard.length) return { supported: false, entries: [], generatedAt: now };
  const entries: PvpEntry[] = [];
  for (const row of response.leaderboard.slice(0, MAX_ROWS)) {
    if (!isRecord(row)) continue;
    const kills = count(row.kills);
    const deaths = count(row.deaths);
    if (kills === null || deaths === null || kills + deaths === 0) continue;
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Unknown Player";
    entries.push({ name, kills, deaths });
  }
  entries.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
  return { supported: true, entries, generatedAt: now };
}

function formatKd(entry: PvpEntry): string {
  return entry.deaths === 0 ? `${entry.kills}.00` : (entry.kills / entry.deaths).toFixed(2);
}

const plural = (value: number, one: string, many: string): string => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

function formatPvpPage(entries: PvpEntry[], page: number, pageSize: number): string {
  const start = (page - 1) * pageSize;
  const rows = entries.slice(start, start + pageSize);
  if (!rows.length) return "No PvP kills have been recorded on this server yet.";
  return rows
    .map((entry, index) => `${MEDALS[start + index] ?? `**${start + index + 1}.**`} ${formatEntryName(entry.name)} — **${plural(entry.kills, "kill", "kills")}** · ${plural(entry.deaths, "death", "deaths")} · K/D ratio **${formatKd(entry)}**`)
    .join("\n");
}

let cached: PvpSnapshot | null = null;
let pending: Promise<PvpSnapshot> | null = null;

/** Shared one-minute snapshot (the Console records combat every 30 seconds); simultaneous callers share one request. */
async function getPvpSnapshot(api: DuneCaller, now = Date.now()): Promise<PvpSnapshot> {
  if (cached && now - cached.generatedAt < CACHE_TTL_MS) return cached;
  pending ??= api
    .call("GET", "/api/players/combat", { query: { leaderboardLimit: "all", killsLimit: 10 } })
    .then((response) => (cached = parsePvpBoard(response, now)))
    .finally(() => {
      pending = null;
    });
  return pending;
}

function resetPvpSnapshotCache(): void {
  cached = null;
  pending = null;
}

export { formatKd, formatPvpPage, getPvpSnapshot, parsePvpBoard, resetPvpSnapshotCache };
export type { PvpEntry, PvpSnapshot };
