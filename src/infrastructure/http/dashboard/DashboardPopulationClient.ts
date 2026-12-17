import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the players-online history from the dashboard (`GET /api/v1/bot/population`, Bearer `DASHBOARD_API_TOKEN`)
 * for the chart and busiest times on `/server status` (#90). The dashboard samples the player count for its portal and
 * answers with one bucket per hour of the last seven days that has samples, the three busiest hours of the day in UTC
 * and the latest sample. `population: null` means the dashboard has no history yet; an older dashboard answers 404.
 * Contract: `tests/fixtures/bot-api/population.json`, byte-identical in both repositories.
 */
export interface PopulationHour {
  /** Start of the UTC hour, epoch milliseconds. */
  at: number;
  /** Mean players online across the hour's samples, one decimal. */
  average: number;
  peak: number;
  samples: number;
}

export interface BusiestHour {
  /** Hour of the day in UTC, 0–23. */
  hour: number;
  average: number;
}

export interface PopulationFeed {
  generatedAt: number;
  /** Oldest first. Hours without samples are absent, not zero: the dashboard was not sampling then. */
  hours: PopulationHour[];
  /** Busiest first, at most three. */
  busiest: BusiestHour[];
  latest: { at: number; online: number } | null;
  samples: number;
}

const MAX_RESPONSE_BYTES = 200_000;
/** Seven days of hourly buckets, with a little slack for a clock edge on the dashboard. */
const MAX_HOURS = 170;
const MAX_PLAYERS = 100_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_PLAYERS;
const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);

function hour(value: unknown): PopulationHour | null {
  if (!record(value)) return null;
  const at = time(value.at);
  if (!Number.isFinite(at) || !count(value.average) || !count(value.peak) || !Number.isInteger(value.samples) || (value.samples as number) < 1) return null;
  return { at, average: value.average, peak: value.peak, samples: value.samples as number };
}

function busiest(value: unknown): BusiestHour | null {
  if (!record(value) || !Number.isInteger(value.hour) || (value.hour as number) < 0 || (value.hour as number) > 23 || !count(value.average)) return null;
  return { hour: value.hour as number, average: value.average };
}

/**
 * Validates the dashboard's answer. Malformed entries are dropped rather than failing the whole card, because the chart
 * is an extra on `/server status` and the Console status must still show.
 *
 * @returns `null` when the dashboard has no history yet.
 * @throws When the envelope itself is not a version 1 population answer.
 */
export function parsePopulationFeed(value: unknown, now = Date.now()): PopulationFeed | null {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard population response");
  if (value.population === null) return null;
  const population = value.population;
  if (!record(population) || !Array.isArray(population.hours) || !Array.isArray(population.busiest)) throw new Error("Invalid dashboard population history");
  const generated = time(value.generatedAt);
  const hours = population.hours.slice(-MAX_HOURS).map(hour).filter((entry): entry is PopulationHour => entry !== null).sort((a, b) => a.at - b.at);
  const latestAt = record(population.latest) ? time(population.latest.at) : Number.NaN;
  const latest = record(population.latest) && Number.isFinite(latestAt) && count(population.latest.online) ? { at: latestAt, online: population.latest.online } : null;
  return {
    generatedAt: Number.isFinite(generated) ? generated : now,
    hours,
    busiest: population.busiest.slice(0, 3).map(busiest).filter((entry): entry is BusiestHour => entry !== null),
    latest,
    samples: Number.isInteger(population.samples) && (population.samples as number) >= 0 ? (population.samples as number) : hours.reduce((sum, entry) => sum + entry.samples, 0),
  };
}

/** No cache: `/server status` already caches its Console calls for ten seconds and the dashboard reads one stored list. */
export class DashboardPopulationClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/population", base);
  }

  public async getPopulation(): Promise<PopulationFeed | null> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      // Short timeout: the status card waits for this alongside the Console calls.
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (!response.ok) throw new Error(`Dashboard population history unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard population response too large");
      return parsePopulationFeed(JSON.parse(body.toString("utf8")), this.now());
    });
  }
}
