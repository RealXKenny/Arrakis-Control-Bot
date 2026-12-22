import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** The last day's biggest market moves (`GET /api/v1/bot/market-report`, Bearer `DASHBOARD_API_TOKEN`, #124). */
export interface MarketMove {
  name: string;
  grade: number | null;
  from: string;
  to: string;
  changePercent: number;
}

export interface MarketReport {
  up: MarketMove[];
  down: MarketMove[];
  /** The dashboard's market page, or null when the dashboard has no public URL. */
  url: string | null;
}

const MAX_RESPONSE_BYTES = 32_000;
const PRICE = /^(0|[1-9]\d{0,29})$/;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function move(value: unknown): MarketMove | null {
  if (!record(value) || typeof value.name !== "string" || typeof value.changePercent !== "number" || !Number.isFinite(value.changePercent)) return null;
  if (typeof value.from !== "string" || !PRICE.test(value.from) || typeof value.to !== "string" || !PRICE.test(value.to)) return null;
  const name = [...value.name.replace(/\p{Cc}/gu, " ").trim()].slice(0, 80).join("");
  const grade = typeof value.grade === "number" && Number.isInteger(value.grade) && value.grade >= 0 && value.grade <= 99 ? value.grade : null;
  return name ? { name, grade, from: value.from, to: value.to, changePercent: value.changePercent } : null;
}

const moves = (value: unknown[]): MarketMove[] => value.slice(0, 5).map(move).filter((entry): entry is MarketMove => entry !== null);

/** Malformed rows are dropped one by one; a malformed answer as a whole throws. */
export function parseMarketReport(value: unknown, origin: string): MarketReport {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.up) || !Array.isArray(value.down)) {
    throw new Error("Invalid dashboard market report response");
  }
  let url: string | null = null;
  if (typeof value.url === "string") {
    try {
      // Only a link to the configured dashboard is ever posted.
      if (new URL(value.url).origin === origin) url = new URL(value.url).toString();
    } catch {
      url = null;
    }
  }
  return { up: moves(value.up), down: moves(value.down), url };
}

export class DashboardMarketReportClient {
  private readonly endpoint: URL;
  private readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/market-report", base);
    this.origin = base.origin;
  }

  public async getReport(): Promise<MarketReport> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      // The dashboard reads several market pages to build it.
      signal: AbortSignal.timeout(45_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (!response.ok) throw new Error(`Dashboard market report unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard market report response too large");
      return parseMarketReport(JSON.parse(body.toString("utf8")), this.origin);
    });
  }
}
