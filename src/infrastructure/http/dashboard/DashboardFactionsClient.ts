import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the dashboard's Atreides vs Harkonnen split (`GET /api/v1/bot/factions`, Bearer `DASHBOARD_API_TOKEN`): how
 * many characters lean to each House and how many are neutral. Counts only, never names or ids.
 */
export interface FactionSplit { atreides: number; harkonnen: number; unaligned: number; unknown: number; truncated: boolean; fetchedAt: number }

const MAX_RESPONSE_BYTES = 10_000;
const CACHE_MS = 5 * 60_000;
const MAX_COUNT = 1_000_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT;

export function parseFactionSplit(value: unknown, now = Date.now()): FactionSplit {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard faction response");
  const { atreides, harkonnen, unaligned, unknown } = value;
  if (!count(atreides) || !count(harkonnen) || !count(unaligned) || !count(unknown)) throw new Error("Invalid dashboard faction counts");
  const fetched = typeof value.fetchedAt === "string" ? Date.parse(value.fetchedAt) : Number.NaN;
  return { atreides, harkonnen, unaligned, unknown, truncated: value.truncated === true, fetchedAt: Number.isFinite(fetched) ? fetched : now };
}

/** Five-minute cache: the dashboard itself recounts at most every 15 minutes. */
export class DashboardFactionsClient {
  private cached?: { split: FactionSplit; readAt: number };
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/factions", base);
  }

  public async getFactions(): Promise<FactionSplit> {
    if (this.cached && this.now() - this.cached.readAt < CACHE_MS) return this.cached.split;
    try {
      return await dashboardRequest(this.fetcher, this.endpoint, {
        // The dashboard's first count walks every character, so give it longer than the other feeds.
        signal: AbortSignal.timeout(60_000),
        redirect: "error",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      }, async (response) => {
        if (!response.ok) throw new Error(`Dashboard faction count unavailable (HTTP ${response.status})`);
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard faction response too large");
        const split = parseFactionSplit(JSON.parse(body.toString("utf8")), this.now());
        this.cached = { split, readAt: this.now() };
        return split;
      });
    } catch (error) {
      if (this.cached) return this.cached.split;
      throw error;
    }
  }
}
