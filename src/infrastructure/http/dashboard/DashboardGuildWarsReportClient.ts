import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** Last week's guild war result (`GET /api/v1/bot/guild-wars-report`, Bearer `DASHBOARD_API_TOKEN`, #119). */
export interface GuildWarsReport {
  week: {
    id: string;
    winners: { place: number; guild: string; kills: number; deaths: number }[];
    rivalries: { guilds: [string, string]; kills: [number, number] }[];
  } | null;
  /** The dashboard's guild wars tab, or null when the dashboard has no public URL. */
  url: string | null;
}

const MAX_RESPONSE_BYTES = 16_000;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const name = (value: unknown): string =>
  typeof value === "string" ? [...value.replace(/\p{Cc}/gu, " ").trim()].slice(0, 80).join("") : "";

/** Malformed rows are dropped one by one; a malformed answer as a whole throws. */
export function parseGuildWarsReport(value: unknown, origin: string): GuildWarsReport {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || (value.week !== null && !record(value.week))) {
    throw new Error("Invalid dashboard guild wars report response");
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
  const week = value.week;
  if (!record(week)) return { week: null, url };
  if (typeof week.id !== "string" || !/^[\w-]{1,20}$/.test(week.id) || !Array.isArray(week.winners) || !Array.isArray(week.rivalries)) {
    throw new Error("Invalid dashboard guild wars report response");
  }
  const winners = week.winners.slice(0, 3).flatMap((row: unknown) =>
    record(row) && count(row.place) && count(row.kills) && count(row.deaths) && name(row.guild)
      ? [{ place: row.place, guild: name(row.guild), kills: row.kills, deaths: row.deaths }]
      : []);
  const rivalries = week.rivalries.slice(0, 3).flatMap((row: unknown) => {
    if (!record(row) || !Array.isArray(row.guilds) || !Array.isArray(row.kills)) return [];
    const [first, second] = [name(row.guilds[0]), name(row.guilds[1])];
    const [a, b] = row.kills as unknown[];
    return first && second && count(a) && count(b)
      ? [{ guilds: [first, second] as [string, string], kills: [a, b] as [number, number] }]
      : [];
  });
  return { week: { id: week.id, winners, rivalries }, url };
}

export class DashboardGuildWarsReportClient {
  private readonly endpoint: URL;
  private readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/guild-wars-report", base);
    this.origin = base.origin;
  }

  public async getReport(): Promise<GuildWarsReport> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (!response.ok) throw new Error(`Dashboard guild wars report unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard guild wars report response too large");
      return parseGuildWarsReport(JSON.parse(body.toString("utf8")), this.origin);
    });
  }
}
