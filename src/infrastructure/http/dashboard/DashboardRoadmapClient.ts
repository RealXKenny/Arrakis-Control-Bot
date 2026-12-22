import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** One public roadmap entry, as the dashboard publishes it on `/api/v2/roadmap`. */
export interface RoadmapEntry {
  title: string;
  summary: string;
  status: "planned" | "in-progress" | "testing" | "released";
  category: "dashboard" | "bot" | "integrations" | "infrastructure";
  number: number;
  url: string;
  targetVersion: string | null;
  updatedAt: string;
}

export interface RoadmapSnapshot {
  entries: RoadmapEntry[];
  fetchedAt: number;
  stale: boolean;
}

const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_CACHE_AGE_MS = 300_000;
const MAX_STALE_AGE_MS = 86_400_000;
const RETRY_DELAY_MS = 30_000;
const STATUSES = new Set(["planned", "in-progress", "testing", "released"]);
const CATEGORIES = new Set(["dashboard", "bot", "integrations", "infrastructure"]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only GitHub issue links are kept, so a compromised dashboard cannot point members anywhere else. */
function issueUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 300) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "github.com" && /^\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(url.pathname) && !url.search && !url.hash ? url.toString() : null;
  } catch {
    return null;
  }
}

function parseRoadmap(value: unknown): RoadmapEntry[] {
  if (!record(value) || value.ok !== true || !record(value.roadmap) || !Array.isArray(value.roadmap.entries) || value.roadmap.entries.length > 500) {
    throw new Error("Invalid dashboard roadmap response");
  }
  const entries: RoadmapEntry[] = [];
  for (const entry of value.roadmap.entries) {
    if (!record(entry)) continue;
    // An entry from the dashboard's roadmap file has no issue behind it: it is listed without a link.
    const url = entry.url === "" ? "" : issueUrl(entry.url);
    if (typeof entry.title !== "string" || !entry.title.trim() || entry.title.length > 300 ||
        typeof entry.status !== "string" || !STATUSES.has(entry.status) ||
        typeof entry.category !== "string" || !CATEGORIES.has(entry.category) ||
        typeof entry.number !== "number" || !Number.isSafeInteger(entry.number) || entry.number < 1 || url === null) continue;
    entries.push({
      title: entry.title.trim(),
      summary: typeof entry.summary === "string" ? entry.summary.slice(0, 1_000) : "",
      status: entry.status as RoadmapEntry["status"],
      category: entry.category as RoadmapEntry["category"],
      number: entry.number,
      url,
      targetVersion: typeof entry.targetVersion === "string" && /^\d+\.\d+\.\d+$/.test(entry.targetVersion) ? entry.targetVersion : null,
      updatedAt: typeof entry.updatedAt === "string" && !Number.isNaN(Date.parse(entry.updatedAt)) ? entry.updatedAt : "",
    });
  }
  return entries;
}

/** Reads the dashboard's public roadmap, shared for five minutes and served stale for up to a day when it fails. */
export class DashboardRoadmapClient {
  private cached?: RoadmapSnapshot;
  private pending?: Promise<RoadmapSnapshot>;
  private retryAfter = 0;
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v2/roadmap", base);
    this.origin = base.origin;
  }

  public async getRoadmap(): Promise<RoadmapSnapshot> {
    if (this.cached && this.now() - this.cached.fetchedAt < MAX_CACHE_AGE_MS) return this.cached;
    if (this.pending) return this.pending;
    if (this.now() < this.retryAfter) return this.staleOrThrow();
    this.pending = this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private staleOrThrow(cause?: unknown): RoadmapSnapshot {
    if (this.cached && this.now() - this.cached.fetchedAt <= MAX_STALE_AGE_MS) return { ...this.cached, stale: true };
    throw new Error("Dashboard roadmap temporarily unavailable", { cause });
  }

  private async refresh(): Promise<RoadmapSnapshot> {
    try {
      return await dashboardRequest(this.fetcher, this.endpoint, { signal: AbortSignal.timeout(10_000), redirect: "error", headers: { Accept: "application/json" } }, async (response) => {
        if (!response.ok) throw new Error("Dashboard roadmap unavailable");
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard roadmap response too large");
        this.cached = { entries: parseRoadmap(JSON.parse(body.toString("utf8"))), fetchedAt: this.now(), stale: false };
        this.retryAfter = 0;
        return this.cached;
      });
    } catch (error) {
      this.retryAfter = this.now() + RETRY_DELAY_MS;
      return this.staleOrThrow(error);
    }
  }
}

export { parseRoadmap };
