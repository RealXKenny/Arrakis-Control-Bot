import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { readId } from "../leaderboard/solariLeaderboard.js";

/**
 * Who is on the game server right now, read from the Console's player directory: `GET /api/players?status=online`
 * for the characters that are connected, and `status=offline` for every other character the server knows. The
 * Console decides who counts as online; the bot only lists and counts what it reports. A character that shows up in
 * both lists (it logged in between the two reads) counts as online. A row in the online list whose own status says
 * `Offline` counts as offline, the same rule the dashboard uses for its online checks, so both show the same people.
 */
interface ActivityPlayer {
  key: string;
  name: string;
  /** When the character last logged out (epoch ms), if the Console reports it or the bot saw it leave. */
  lastSeen?: number;
}

interface PlayerActivitySnapshot {
  online: ActivityPlayer[];
  /** Null when the offline list could not be read; the online count is still good. */
  offline: ActivityPlayer[] | null;
  /** True when the offline list was longer than the bot reads, so the offline count is a lower bound. */
  offlineTruncated: boolean;
  generatedAt: number;
}

type DuneCaller = Pick<DuneApi, "call">;
type Status = "online" | "offline";

const PAGE_SIZE = 100;
const MAX_PAGES: Record<Status, number> = { online: 10, offline: 20 };

function readName(row: Record<string, unknown>): string {
  for (const key of ["character_name", "characterName", "name", "playerName"]) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim().replace(/\p{Cc}/gu, " ");
  }
  return "Unknown player";
}

/** The row's own connection status says Offline (the dashboard's rule: a row without a status is taken as listed). */
function saysOffline(row: unknown): boolean {
  if (!isRecord(row)) return false;
  const status = row.actual_online_status ?? row.online_status ?? row.onlineStatus;
  return typeof status === "string" && status.trim().toLowerCase() === "offline";
}

const LAST_SEEN_FIELDS = ["last_logout_time", "lastLogoutTime", "last_offline_time", "lastOfflineTime", "last_seen", "lastSeen"] as const;
/** Anything before this is a placeholder date (such as 0 or 1970), not a real logout. */
const EARLIEST_LAST_SEEN = Date.UTC(2020, 0, 1);

/**
 * The character's last logout from the first field the Console fills in: an ISO date, or epoch seconds or
 * milliseconds. Placeholder and future dates are ignored so a bad clock never shows "in 3 hours".
 */
function readLastSeen(row: Record<string, unknown>, now: number): number | undefined {
  for (const key of LAST_SEEN_FIELDS) {
    const value = row[key];
    if (value === undefined || value === null || value === "") continue;
    const numeric = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
    const time = Number.isFinite(numeric) ? (numeric < 1e12 ? numeric * 1_000 : numeric) : typeof value === "string" ? Date.parse(value) : NaN;
    if (Number.isFinite(time) && time >= EARLIEST_LAST_SEEN && time <= now + 5 * 60_000) return Math.min(Math.floor(time), now);
  }
  return undefined;
}

/** One key per character: its id, otherwise its account and name, so two unnamed rows never merge by accident. */
function playerKey(row: Record<string, unknown>, name: string): string {
  const id = readId(row);
  if (id) return `id:${id}`;
  const account = typeof row.funcom_id === "string" && row.funcom_id.trim() ? row.funcom_id.trim() : "";
  return `name:${account}|${name}`;
}

/** Directory rows → one entry per character, sorted by name; a character listed twice keeps its latest logout. */
function toPlayers(rows: unknown[], now = Date.now()): ActivityPlayer[] {
  const players = new Map<string, ActivityPlayer>();
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const name = readName(row);
    const key = playerKey(row, name);
    const lastSeen = readLastSeen(row, now);
    const existing = players.get(key);
    if (!existing) players.set(key, lastSeen === undefined ? { key, name } : { key, name, lastSeen });
    else if (lastSeen !== undefined && lastSeen > (existing.lastSeen ?? 0)) existing.lastSeen = lastSeen;
  }
  return [...players.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.key.localeCompare(b.key));
}

async function readDirectory(api: DuneCaller, status: Status): Promise<{ rows: unknown[]; truncated: boolean }> {
  const rows: unknown[] = [];
  for (let page = 0; page < MAX_PAGES[status]; page++) {
    const response = await api.call("GET", "/api/players", { query: { status, page, pageSize: PAGE_SIZE } });
    if (!isRecord(response) || !Array.isArray(response.rows)) throw new Error("Invalid player directory response.");
    rows.push(...response.rows);
    const total = Number(response.totalCount);
    if (response.rows.length < PAGE_SIZE || (Number.isFinite(total) && (page + 1) * PAGE_SIZE >= total)) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/** Reads both lists. The online list must answer; a failed offline read leaves `offline` null. */
async function fetchPlayerActivity(api: DuneCaller, now = Date.now()): Promise<PlayerActivitySnapshot> {
  const [online, offline] = await Promise.allSettled([readDirectory(api, "online"), readDirectory(api, "offline")]);
  if (online.status === "rejected") throw online.reason;
  const listedOffline = online.value.rows.filter(saysOffline);
  // Online characters never show a last-seen time.
  const onlinePlayers = toPlayers(online.value.rows.filter((row) => !saysOffline(row)), now).map(({ key, name }) => ({ key, name }));
  if (offline.status === "rejected") return { online: onlinePlayers, offline: null, offlineTruncated: false, generatedAt: now };
  const onlineKeys = new Set(onlinePlayers.map((player) => player.key));
  // Dev note: Schrödinger's Fremen logged in between two reads; we open the box and call them online.
  const offlinePlayers = toPlayers([...offline.value.rows, ...listedOffline], now).filter((player) => !onlineKeys.has(player.key));
  return { online: onlinePlayers, offline: offlinePlayers, offlineTruncated: offline.value.truncated, generatedAt: now };
}

/**
 * Only the online count, for the stat counter channels: one read of the online list with the same rules as
 * `fetchPlayerActivity`, so both show the same number without reading every offline character.
 */
async function fetchOnlinePlayerCount(api: DuneCaller): Promise<number> {
  const { rows } = await readDirectory(api, "online");
  return toPlayers(rows.filter((row) => !saysOffline(row))).length;
}

export { fetchOnlinePlayerCount, fetchPlayerActivity, playerKey, readDirectory, readName, saysOffline, toPlayers };
export type { ActivityPlayer, PlayerActivitySnapshot };
