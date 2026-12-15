import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** One opened door's gift, as the dashboard publishes it on `/api/v2/advent?view=public`. Closed doors carry none. */
export interface AdventGift {
  day: number;
  name: string;
  quantity: number;
}

export interface AdventSnapshot {
  phase: "upcoming" | "open" | "ended";
  enabled: boolean;
  /** Doors open so far. */
  opened: number;
  startsAt: number;
  nextDay: number | null;
  nextOpensAt: number | null;
  gifts: AdventGift[];
  fetchedAt: number;
  stale: boolean;
}

const MAX_RESPONSE_BYTES = 200_000;
const MAX_CACHE_AGE_MS = 60_000;
const MAX_STALE_AGE_MS = 6 * 3_600_000;
const RETRY_DELAY_MS = 30_000;
const PHASES = new Set(["upcoming", "open", "ended"]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const time = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null);

/** Item names are shown as plain text: no markdown, links or mentions can come in from the dashboard. */
function plain(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[[\]()<>@*_`~|#]/g, "").trim().slice(0, 80);
}

function parseAdvent(value: unknown): Omit<AdventSnapshot, "fetchedAt" | "stale"> {
  if (!record(value) || value.ok !== true || typeof value.phase !== "string" || !PHASES.has(value.phase) || !Array.isArray(value.doors) || value.doors.length > 31) {
    throw new Error("Invalid dashboard advent response");
  }
  const startsAt = time(value.startsAt);
  const opened = typeof value.opened === "number" && Number.isInteger(value.opened) ? Math.max(0, Math.min(25, value.opened)) : 0;
  if (!startsAt) throw new Error("Invalid dashboard advent response");
  const gifts: AdventGift[] = [];
  for (const door of value.doors) {
    if (!record(door) || door.open !== true || !record(door.gift) || typeof door.day !== "number" || !Number.isInteger(door.day) || door.day < 1 || door.day > 25) continue;
    const { name, quantity } = door.gift;
    if (typeof name !== "string" || !plain(name) || typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) continue;
    gifts.push({ day: door.day, name: plain(name), quantity });
  }
  const nextDay = typeof value.nextDay === "number" && Number.isInteger(value.nextDay) ? value.nextDay : null;
  return {
    phase: value.phase as AdventSnapshot["phase"],
    enabled: value.enabled !== false,
    opened,
    startsAt,
    nextDay,
    nextOpensAt: nextDay ? time(value.nextOpensAt) : null,
    gifts: gifts.sort((a, b) => a.day - b.day),
  };
}

/** Reads the dashboard's public advent calendar, shared for a minute and served stale for a few hours when it fails. */
export class DashboardAdventClient {
  private cached?: AdventSnapshot;
  private pending?: Promise<AdventSnapshot>;
  private retryAfter = 0;
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v2/advent?view=public", base);
    this.origin = base.origin;
  }

  public async getAdvent(): Promise<AdventSnapshot> {
    // A door that opened since the last reading must show at once, so a cached copy never outlives the next door.
    const cached = this.cached;
    if (cached && this.now() - cached.fetchedAt < MAX_CACHE_AGE_MS && !(cached.nextOpensAt && this.now() >= cached.nextOpensAt)) return cached;
    if (this.pending) return this.pending;
    if (this.now() < this.retryAfter) return this.staleOrThrow();
    this.pending = this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private staleOrThrow(cause?: unknown): AdventSnapshot {
    if (this.cached && this.now() - this.cached.fetchedAt <= MAX_STALE_AGE_MS) return { ...this.cached, stale: true };
    throw new Error("Dashboard advent calendar temporarily unavailable", { cause });
  }

  private async refresh(): Promise<AdventSnapshot> {
    try {
      return await dashboardRequest(this.fetcher, this.endpoint, { signal: AbortSignal.timeout(10_000), redirect: "error", headers: { Accept: "application/json" } }, async (response) => {
        if (!response.ok) throw new Error("Dashboard advent calendar unavailable");
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard advent response too large");
        this.cached = { ...parseAdvent(JSON.parse(body.toString("utf8"))), fetchedAt: this.now(), stale: false };
        this.retryAfter = 0;
        return this.cached;
      });
    } catch (error) {
      this.retryAfter = this.now() + RETRY_DELAY_MS;
      return this.staleOrThrow(error);
    }
  }
}

export { parseAdvent };
