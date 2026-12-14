import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { formatEntryName, formatSolari, listPlayers, parseBalance } from "./solariLeaderboard.js";

/**
 * Processed Ice and base builder rankings for `/leaderboard ice`, `/leaderboard builders` and their live posts. The
 * Console ranks neither, so one shared crawl reads, per character in the player directory:
 * - `GET /api/players/{id}/processed-ice`: the Processed Ice the character carries (game 1.6.0 item currency, the same
 *   number `/profile` shows),
 * - `GET /api/players/{id}/bases?access=owner`: the bases the character owns (permission rank 1, so a base shared by
 *   co-owners counts once, for its owner) with their `piece_count` (building pieces) and `placeable_count`,
 * - `GET /api/bases/{id}/inventory` per owned base: the Processed Ice stored there.
 * Unreadable characters are counted, never guessed. Ids are only used to merge rows and are never shown.
 */
interface HoldingsEntry {
  id: string;
  name: string;
  /** Processed Ice the character carries, or null when this Console cannot read it (game before 1.6.0). */
  iceCarried: string | null;
  /** Processed Ice stored in the bases the character owns. */
  iceStored: string;
  /** Building pieces across the bases the character owns. */
  pieces: number;
  /** Placed objects (machines, storage, furniture) across the bases the character owns. */
  placeables: number;
  bases: number;
}

interface IceEntry {
  name: string;
  carried: string;
  stored: string;
  total: string;
}

interface BuilderEntry {
  name: string;
  pieces: number;
  placeables: number;
  bases: number;
}

interface HoldingsSnapshot {
  /** False when the Console cannot read Processed Ice at all. */
  iceSupported: boolean;
  /** False when the Console cannot list bases at all. */
  basesSupported: boolean;
  ice: IceEntry[];
  builders: BuilderEntry[];
  failed: number;
  truncated: boolean;
  generatedAt: number;
}

type DuneCaller = Pick<DuneApi, "call">;

const CONCURRENCY = 8;
const CACHE_TTL_MS = 5 * 60 * 1_000;
const MAX_OWNED_BASES = 20;
const PROCESSED_ICE = "ProcessedIce";
const BASE_ID = /^\d{1,20}$/;
const MEDALS = ["🥇", "🥈", "🥉"];

const count = (value: unknown): number | null => {
  const number = typeof value === "string" && /^\d{1,12}$/.test(value.trim()) ? Number(value) : value;
  return Number.isSafeInteger(number) && (number as number) >= 0 ? (number as number) : null;
};

/** `processed-ice`: `{ capabilities: { processedIce }, total }`. `undefined` = this Console cannot read it; null = bad reply. */
function parseProcessedIce(response: unknown): string | null | undefined {
  if (!isRecord(response)) return null;
  if (response.supported === false || (isRecord(response.capabilities) && response.capabilities.processedIce === false)) return undefined;
  const total = parseBalance(response.total);
  return total === null || total.startsWith("-") ? null : total;
}

interface OwnedBase {
  id: string;
  pieces: number;
  placeables: number;
}

/** `bases?access=owner` rows with their piece counts; `[]` when the server cannot list bases, null on a bad reply. */
function parseOwnedBaseRows(response: unknown): { supported: boolean; bases: OwnedBase[] } | null {
  if (!isRecord(response)) return null;
  if (response.supported === false || (isRecord(response.capabilities) && response.capabilities.bases === false)) return { supported: false, bases: [] };
  if (!Array.isArray(response.rows)) return null;
  const bases = new Map<string, OwnedBase>();
  for (const row of response.rows) {
    if (!isRecord(row)) continue;
    if (typeof row.relationship === "string" && row.relationship.trim().toLowerCase() !== "owner") continue;
    const id = typeof row.base_id === "number" ? String(row.base_id) : row.base_id;
    if (typeof id !== "string" || !BASE_ID.test(id) || bases.has(id)) continue;
    bases.set(id, { id, pieces: count(row.piece_count) ?? 0, placeables: count(row.placeable_count) ?? 0 });
  }
  return { supported: true, bases: [...bases.values()].slice(0, MAX_OWNED_BASES) };
}

/** `/api/bases/{id}/inventory`: the Processed Ice stored there (`items[]` is merged per item template). */
function parseBaseProcessedIce(response: unknown): string | null {
  if (!isRecord(response)) return null;
  if (response.supported === false) return "0";
  if (!Array.isArray(response.items)) return null;
  let total = 0n;
  for (const item of response.items) {
    if (!isRecord(item) || item.templateId !== PROCESSED_ICE) continue;
    const quantity = parseBalance(item.quantity);
    if (quantity === null || quantity.startsWith("-")) return null;
    total += BigInt(quantity);
  }
  return total.toString();
}

const bigDesc = (left: string, right: string): number => {
  const a = BigInt(left);
  const b = BigInt(right);
  return a === b ? 0 : a > b ? -1 : 1;
};

/** Ice: most in total first. Builders: most pieces, then most placed objects. Names break ties. */
function rankHoldings(entries: HoldingsEntry[]): { ice: IceEntry[]; builders: BuilderEntry[] } {
  const ice = entries
    .filter((entry) => entry.iceCarried !== null)
    .map((entry) => ({ name: entry.name, carried: entry.iceCarried!, stored: entry.iceStored, total: (BigInt(entry.iceCarried!) + BigInt(entry.iceStored)).toString() }))
    .sort((a, b) => bigDesc(a.total, b.total) || a.name.localeCompare(b.name));
  const builders = entries
    .filter((entry) => entry.bases > 0)
    .map((entry) => ({ name: entry.name, pieces: entry.pieces, placeables: entry.placeables, bases: entry.bases }))
    .sort((a, b) => b.pieces - a.pieces || b.placeables - a.placeables || a.name.localeCompare(b.name));
  return { ice, builders };
}

async function fetchHoldingsSnapshot(api: DuneCaller, now = Date.now()): Promise<HoldingsSnapshot> {
  const { players, truncated } = await listPlayers(api);
  const queue = [...players];
  const entries: HoldingsEntry[] = [];
  let failed = 0;
  let iceSeen = false;
  let basesSeen = false;

  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [id, name] = next;
      try {
        const [iceReply, basesReply] = await Promise.all([
          api.call("GET", "/api/players/{playerId}/processed-ice", { routeParams: { playerId: id } }),
          api.call("GET", "/api/players/{playerId}/bases", { routeParams: { playerId: id }, query: { access: "owner" } }),
        ]);
        const carried = parseProcessedIce(iceReply);
        const owned = parseOwnedBaseRows(basesReply);
        if (carried === null || owned === null) {
          failed++;
          continue;
        }
        if (carried !== undefined) iceSeen = true;
        if (owned.supported) basesSeen = true;
        let stored = 0n;
        if (carried !== undefined) {
          for (const base of owned.bases) {
            const ice = parseBaseProcessedIce(await api.call("GET", "/api/bases/{baseId}/inventory", { routeParams: { baseId: base.id } }));
            if (ice === null) throw new Error("Unreadable base inventory.");
            stored += BigInt(ice);
          }
        }
        entries.push({
          id,
          name,
          iceCarried: carried ?? null,
          iceStored: stored.toString(),
          pieces: owned.bases.reduce((sum, base) => sum + base.pieces, 0),
          placeables: owned.bases.reduce((sum, base) => sum + base.placeables, 0),
          bases: owned.bases.length,
        });
      } catch {
        failed++;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  if (!entries.length && failed > 0) throw new Error("No Processed Ice or base readings could be retrieved.");
  return { ...rankHoldings(entries), iceSupported: iceSeen || !entries.length, basesSupported: basesSeen || !entries.length, failed, truncated, generatedAt: now };
}

const rank = (index: number): string => MEDALS[index] ?? `**${index + 1}.**`;
const plural = (value: number, one: string, many: string): string => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

function formatIcePage(entries: IceEntry[], page: number, pageSize: number): string {
  const start = (page - 1) * pageSize;
  const rows = entries.slice(start, start + pageSize);
  if (!rows.length) return "No Processed Ice has been found on this server yet.";
  return rows.map((entry, index) => `${rank(start + index)} ${formatEntryName(entry.name)} — **${formatSolari(entry.total)}** Processed Ice\n-# ${formatSolari(entry.carried)} carried · ${formatSolari(entry.stored)} in bases`).join("\n");
}

function formatBuilderPage(entries: BuilderEntry[], page: number, pageSize: number): string {
  const start = (page - 1) * pageSize;
  const rows = entries.slice(start, start + pageSize);
  if (!rows.length) return "No player owns a base on this server yet.";
  return rows
    .map((entry, index) => `${rank(start + index)} ${formatEntryName(entry.name)} — **${plural(entry.pieces, "piece", "pieces")}**\n-# ${plural(entry.bases, "base", "bases")} · ${plural(entry.placeables, "object placed", "objects placed")}`)
    .join("\n");
}

let cached: HoldingsSnapshot | null = null;
let pending: Promise<HoldingsSnapshot> | null = null;

/** Shared five-minute snapshot for both boards; simultaneous callers share one crawl. */
async function getHoldingsSnapshot(api: DuneCaller, now = Date.now()): Promise<HoldingsSnapshot> {
  if (cached && now - cached.generatedAt < CACHE_TTL_MS) return cached;
  pending ??= fetchHoldingsSnapshot(api, now)
    .then((snapshot) => (cached = snapshot))
    .finally(() => {
      pending = null;
    });
  return pending;
}

function resetHoldingsSnapshotCache(): void {
  cached = null;
  pending = null;
}

export { fetchHoldingsSnapshot, formatBuilderPage, formatIcePage, getHoldingsSnapshot, parseBaseProcessedIce, parseOwnedBaseRows, parseProcessedIce, rankHoldings, resetHoldingsSnapshotCache };
export type { BuilderEntry, HoldingsEntry, HoldingsSnapshot, IceEntry };
