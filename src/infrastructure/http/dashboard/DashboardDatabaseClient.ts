import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** A column as the dashboard's database viewer shows it. `hidden` columns are sent as "[hidden]". */
export interface ViewerColumn {
  name: string;
  type: string;
  nullable: boolean;
  hidden: boolean;
}

export interface ViewerTable {
  schema: string;
  name: string;
  estimatedRows: number;
  columns: ViewerColumn[];
}

export interface ViewerRowsPage {
  schema: string;
  table: string;
  columns: ViewerColumn[];
  rows: Array<Array<string | null>>;
  offset: number;
  limit: number;
  total: number;
  totalCapped: boolean;
  orderBy: string | null;
  descending: boolean;
}

export type ViewerResult = { kind: "tables"; tables: ViewerTable[] } | ({ kind: "rows" } & ViewerRowsPage);

export interface ViewerRowsRequest {
  kind: "rows";
  schema: string;
  table: string;
  offset: number;
  limit: 25 | 50 | 100;
  orderBy: string | null;
  descending: boolean;
  filter: { column: string; contains: string } | null;
}

/** One owner request from the dashboard's database viewer. Read-only by construction: there is no free-form SQL. */
export type ViewerRequest = { id: string } & ({ kind: "tables" } | ViewerRowsRequest);

export type ViewerAnswer = { id: string } & ({ ok: true; result: ViewerResult } | { ok: false; error: string });

/** What the bot sends on each check (`POST /api/v1/bot/database`): its version and the answers to the last requests. */
export interface DatabaseExchange {
  version: string;
  answers: ViewerAnswer[];
}

export interface DatabaseExchangeAnswer {
  pollMs: number;
  requests: ViewerRequest[];
}

const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_REQUESTS = 3;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]{0,62}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LIMITS = new Set([25, 50, 100]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && IDENTIFIER.test(value);

function parseRequest(value: unknown): ViewerRequest | null {
  if (!record(value) || typeof value.id !== "string" || !UUID.test(value.id)) return null;
  if (value.kind === "tables") return { id: value.id, kind: "tables" };
  if (value.kind !== "rows") return null;
  const { schema, table, offset, limit, orderBy, descending, filter } = value;
  if (!identifier(schema) || !identifier(table)) return null;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) return null;
  if (typeof limit !== "number" || !LIMITS.has(limit)) return null;
  if (orderBy !== null && !identifier(orderBy)) return null;
  if (typeof descending !== "boolean") return null;
  let parsedFilter: ViewerRowsRequest["filter"] = null;
  if (filter !== null) {
    if (!record(filter) || !identifier(filter.column) || typeof filter.contains !== "string") return null;
    const contains = filter.contains.trim();
    if (!contains || contains.length > 100) return null;
    parsedFilter = { column: filter.column, contains };
  }
  return { id: value.id, kind: "rows", schema, table, offset, limit: limit as ViewerRowsRequest["limit"], orderBy, descending, filter: parsedFilter };
}

/** Reads the dashboard's answer. A request the bot does not understand is dropped (the owner's page then times out). */
export function parseDatabaseAnswer(value: unknown): DatabaseExchangeAnswer {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard database response");
  const { pollMs, requests } = value;
  if (typeof pollMs !== "number" || !Number.isFinite(pollMs) || !Array.isArray(requests)) throw new Error("Invalid dashboard database response");
  return {
    pollMs: Math.min(60_000, Math.max(1_000, Math.round(pollMs))),
    requests: requests.slice(0, MAX_REQUESTS).map(parseRequest).filter((request): request is ViewerRequest => request !== null),
  };
}

/** An older dashboard has no database viewer; the bot stops asking until it restarts. */
export class DatabaseViewerUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no database viewer (older than 2.0.40)");
  }
}

/**
 * Pulls the owner's database viewer requests from the dashboard and posts the answers back. The bot pulls; the
 * dashboard never calls the bot and never connects to PostgreSQL (Bearer `DASHBOARD_API_TOKEN`).
 */
export class DashboardDatabaseClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/database", base);
  }

  public async exchange(exchange: DatabaseExchange): Promise<DatabaseExchangeAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(exchange),
    }, async (response) => {
      if (response.status === 404) {
        await response.arrayBuffer().catch(() => undefined);
        throw new DatabaseViewerUnsupportedError();
      }
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        throw new Error(`Dashboard database viewer unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard database response too large");
      return parseDatabaseAnswer(JSON.parse(body.toString("utf8")));
    });
  }
}
