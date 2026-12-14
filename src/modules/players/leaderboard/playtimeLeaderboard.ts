import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { formatEntryName, readId } from "./solariLeaderboard.js";

/**
 * Playtime ranking for `/leaderboard playtime` and the live playtime post: every character in the Console's player
 * directory (`GET /api/players?status=all`, the same `total_playtime_seconds` that `/profile` shows), most time played
 * first. One directory crawl, no per-player calls. Characters without a readable playtime are counted, never ranked.
 */
interface PlaytimeEntry {
  id: string;
  name: string;
  seconds: number;
}

interface PlaytimeSnapshot {
  entries: PlaytimeEntry[];
  missing: number;
  truncated: boolean;
  generatedAt: number;
}

type DuneCaller = Pick<DuneApi, "call">;

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const CACHE_TTL_MS = 5 * 60 * 1_000;
const MEDALS = ["🥇", "🥈", "🥉"];

function readName(row: Record<string, unknown>): string {
  for (const key of ["character_name", "characterName", "name"]) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "Unknown player";
}

function readSeconds(row: Record<string, unknown>): number | null {
  for (const key of ["total_playtime_seconds", "totalPlaytimeSeconds", "playtime_seconds", "playtimeSeconds"]) {
    const raw = row[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }
  return null;
}

/** Sorts directory rows into a ranking; rows of the same character keep the highest playtime. */
function rankPlaytime(rows: unknown[]): { entries: PlaytimeEntry[]; missing: number } {
  const byId = new Map<string, PlaytimeEntry>();
  const missingIds = new Set<string>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const id = readId(row);
    if (!id) continue;
    const seconds = readSeconds(row);
    if (seconds === null) {
      missingIds.add(id);
      continue;
    }
    const known = byId.get(id);
    if (!known || seconds > known.seconds) byId.set(id, { id, name: readName(row), seconds });
  }
  for (const id of byId.keys()) missingIds.delete(id);
  const entries = [...byId.values()].sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { entries, missing: missingIds.size };
}

async function fetchPlaytimeSnapshot(api: DuneCaller, now = Date.now()): Promise<PlaytimeSnapshot> {
  const rows: unknown[] = [];
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await api.call("GET", "/api/players", { query: { status: "all", page, pageSize: PAGE_SIZE } });
    if (!isRecord(response) || !Array.isArray(response.rows)) throw new Error("Invalid player directory response.");
    rows.push(...response.rows);
    const total = Number(response.totalCount);
    if (response.rows.length < PAGE_SIZE || (Number.isFinite(total) && (page + 1) * PAGE_SIZE >= total)) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }
  return { ...rankPlaytime(rows), truncated, generatedAt: now };
}

/** `1234567` seconds → `342h 56m`. Hours keep counting past a day, as players compare total hours. */
function formatHours(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60).toLocaleString("en-US")}h ${minutes % 60}m`;
}

function formatPlaytimePage(entries: PlaytimeEntry[], page: number, pageSize: number): string {
  const start = (page - 1) * pageSize;
  const rows = entries.slice(start, start + pageSize);
  if (!rows.length) return "No playtime has been recorded on this server yet.";
  return rows.map((entry, index) => `${MEDALS[start + index] ?? `**${start + index + 1}.**`} ${formatEntryName(entry.name)} — **${formatHours(entry.seconds)}**`).join("\n");
}

let cached: PlaytimeSnapshot | null = null;
let pending: Promise<PlaytimeSnapshot> | null = null;

/** Shared five-minute snapshot; simultaneous callers share one directory crawl. */
async function getPlaytimeSnapshot(api: DuneCaller, now = Date.now()): Promise<PlaytimeSnapshot> {
  if (cached && now - cached.generatedAt < CACHE_TTL_MS) return cached;
  pending ??= fetchPlaytimeSnapshot(api, now)
    .then((snapshot) => (cached = snapshot))
    .finally(() => {
      pending = null;
    });
  return pending;
}

function resetPlaytimeSnapshotCache(): void {
  cached = null;
  pending = null;
}

export { fetchPlaytimeSnapshot, formatHours, formatPlaytimePage, getPlaytimeSnapshot, rankPlaytime, resetPlaytimeSnapshotCache };
export type { PlaytimeEntry, PlaytimeSnapshot };
