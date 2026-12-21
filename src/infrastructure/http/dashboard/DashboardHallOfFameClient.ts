import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the dashboard's hall of fame (`GET /api/v1/bot/hall-of-fame`, Bearer `DASHBOARD_API_TOKEN`): the podiums of
 * the last eight closed weeks of the Solaris race and the dungeon runs race, and the characters with the most weekly
 * wins. Character names only, never ids.
 */
export interface HallWinner { place: number; name: string | null; prize: string; gain?: string; runs?: number }
export interface HallWeek { weekId: string; solaris: HallWinner[]; dungeons: HallWinner[] }
export interface HallChampion { name: string | null; wins: number; podiums: number }
export interface HallOfFame { weeks: HallWeek[]; champions: { solaris: HallChampion[]; dungeons: HallChampion[] }; fetchedAt: number }

const MAX_RESPONSE_BYTES = 100_000;
const CACHE_MS = 5 * 60_000;
const WEEK_ID = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,30}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const name = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, 64) : null);
const count = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);

function winners(value: unknown): HallWinner[] {
  if (!Array.isArray(value)) return [];
  const list: HallWinner[] = [];
  for (const entry of value.slice(0, 3)) {
    if (!record(entry)) continue;
    const place = count(entry.place);
    if (!place || typeof entry.prize !== "string" || !AMOUNT.test(entry.prize)) continue;
    const winner: HallWinner = { place, name: name(entry.name), prize: entry.prize };
    if (typeof entry.gain === "string" && AMOUNT.test(entry.gain)) winner.gain = entry.gain;
    const runs = count(entry.runs);
    if (runs !== null) winner.runs = runs;
    list.push(winner);
  }
  return list;
}

function champions(value: unknown): HallChampion[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).flatMap((entry) => {
    if (!record(entry)) return [];
    const wins = count(entry.wins);
    const podiums = count(entry.podiums);
    return wins === null || podiums === null ? [] : [{ name: name(entry.name), wins, podiums }];
  });
}

export function parseHallOfFame(value: unknown, now = Date.now()): HallOfFame {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.weeks) || !record(value.champions)) throw new Error("Invalid dashboard hall of fame response");
  const weeks = value.weeks.slice(0, 12).flatMap((week) => (record(week) && typeof week.weekId === "string" && WEEK_ID.test(week.weekId) ? [{ weekId: week.weekId, solaris: winners(week.solaris), dungeons: winners(week.dungeons) }] : []));
  return { weeks, champions: { solaris: champions(value.champions.solaris), dungeons: champions(value.champions.dungeons) }, fetchedAt: now };
}

/** Five-minute cache: the hall of fame only changes when a week closes. */
export class DashboardHallOfFameClient {
  private cached?: HallOfFame;
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/hall-of-fame", base);
  }

  public async getHallOfFame(): Promise<HallOfFame> {
    if (this.cached && this.now() - this.cached.fetchedAt < CACHE_MS) return this.cached;
    try {
      return await dashboardRequest(this.fetcher, this.endpoint, {
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      }, async (response) => {
        if (!response.ok) throw new Error(`Dashboard hall of fame unavailable (HTTP ${response.status})`);
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard hall of fame response too large");
        this.cached = parseHallOfFame(JSON.parse(body.toString("utf8")), this.now());
        return this.cached;
      });
    } catch (error) {
      if (this.cached) return this.cached;
      throw error;
    }
  }
}
