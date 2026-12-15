import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads an item's observed market price history from the dashboard (`GET /api/v1/bot/market-history`, Bearer
 * `DASHBOARD_API_TOKEN`) for `/market-history`: the best match for a search, its current lowest asking price and the
 * lowest observed asking price per hour over the last five days. Shared exchange data only; prices stay decimal strings.
 */
export interface MarketHistoryItem {
  templateId: string;
  name: string;
  grade: number | null;
  lowestPrice: string | null;
  listings: string | null;
  units: string | null;
}

export interface MarketHistoryHour { at: number; lowest: string }

export interface MarketHistorySummary {
  low: string;
  high: string;
  first: string;
  last: string;
  changePercent: number | null;
}

export type MarketHistory =
  | {
    status: "ok";
    item: MarketHistoryItem;
    others: Array<{ name: string; grade: number | null }>;
    hours: MarketHistoryHour[];
    summary: MarketHistorySummary | null;
    url: string;
  }
  | { status: "not-found" | "unavailable" | "limited" };

const MAX_RESPONSE_BYTES = 64_000;
const SNOWFLAKE = /^\d{15,25}$/;
const DECIMAL = /^(0|[1-9]\d{0,39})$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const decimal = (value: unknown): string | null => (typeof value === "string" && DECIMAL.test(value) ? value : null);
const grade = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99 ? value : null);
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.length >= 1 && value.length <= max ? value : null);

function invalid(): never {
  throw new Error("Invalid dashboard market history response");
}

function parseSummary(value: unknown): MarketHistorySummary | null {
  if (!record(value)) return null;
  const low = decimal(value.low), high = decimal(value.high), first = decimal(value.first), last = decimal(value.last);
  if (low === null || high === null || first === null || last === null) return null;
  const change = typeof value.changePercent === "number" && Number.isFinite(value.changePercent) ? value.changePercent : null;
  return { low, high, first, last, changePercent: change };
}

export function parseMarketHistory(value: unknown, origin: string): MarketHistory {
  if (!record(value) || value.apiVersion !== "1") invalid();
  if (value.status === "not-found" || value.status === "unavailable" || value.status === "limited") return { status: value.status };
  if (value.ok !== true || value.status !== "ok" || !record(value.item)) invalid();
  const name = text(value.item.name, 120);
  const templateId = text(value.item.templateId, 200);
  if (name === null || templateId === null) invalid();
  const item: MarketHistoryItem = {
    templateId,
    name,
    grade: grade(value.item.grade),
    lowestPrice: decimal(value.item.lowestPrice),
    listings: decimal(value.item.listings),
    units: decimal(value.item.units),
  };
  const others = (Array.isArray(value.others) ? value.others : [])
    .slice(0, 5)
    .flatMap((entry) => {
      const otherName = record(entry) ? text(entry.name, 120) : null;
      return otherName === null ? [] : [{ name: otherName, grade: grade((entry as Record<string, unknown>).grade) }];
    });
  const hours = (Array.isArray(value.hours) ? value.hours : [])
    .slice(0, 200)
    .flatMap((entry) => {
      if (!record(entry) || typeof entry.at !== "string") return [];
      const at = Date.parse(entry.at);
      const lowest = decimal(entry.lowest);
      return Number.isFinite(at) && lowest !== null ? [{ at, lowest }] : [];
    });
  let url = `${origin}/market/planner`;
  if (typeof value.url === "string") {
    try {
      // Links only ever point back at the dashboard the bot is configured for.
      if (new URL(value.url).origin === origin) url = new URL(value.url).toString();
    } catch {
      // Keep the default link.
    }
  }
  return { status: "ok", item, others, hours, summary: parseSummary(value.summary), url };
}

export class DashboardMarketHistoryClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/market-history", base);
    this.origin = base.origin;
  }

  public async getHistory(request: { userId: string; search: string; grade: number | null }): Promise<MarketHistory> {
    const search = request.search.trim();
    if (!SNOWFLAKE.test(request.userId) || search.length < 2 || search.length > 100) throw new Error("Invalid market history lookup");
    const url = new URL(this.endpoint);
    url.searchParams.set("userId", request.userId);
    url.searchParams.set("q", search);
    if (request.grade !== null && Number.isInteger(request.grade) && request.grade >= 0 && request.grade <= 99) url.searchParams.set("grade", String(request.grade));
    return dashboardRequest(this.fetcher, url, {
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        return { status: "limited" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard market history unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard market history response too large");
      return parseMarketHistory(JSON.parse(body.toString("utf8")), this.origin);
    });
  }
}
