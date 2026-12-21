import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the active Deep Desert spice fields from the dashboard (`GET /api/v1/bot/spice`, Bearer
 * `DASHBOARD_API_TOKEN`): each field's game id, sector and size tier. The dashboard reads them from the Console every
 * 30 seconds; an older dashboard answers 404.
 */
export type SpiceSize = "small" | "medium" | "large";

export interface SpiceField { id: string; sector: string | null; size: SpiceSize | null }

export interface SpiceReading {
  observedAt: number;
  /** Empty when the Console reports no active fields. */
  fields: SpiceField[];
}

const MAX_RESPONSE_BYTES = 100_000;
const MAX_FIELDS = 300;
const FIELD_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const SECTOR = /^[A-I][1-9]$/;
const SIZES = new Set<SpiceSize>(["small", "medium", "large"]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function field(value: unknown): SpiceField | null {
  if (!record(value) || typeof value.id !== "string" || !FIELD_ID.test(value.id)) return null;
  const sector = typeof value.sector === "string" && SECTOR.test(value.sector) ? value.sector : null;
  const size = typeof value.size === "string" && SIZES.has(value.size as SpiceSize) ? (value.size as SpiceSize) : null;
  return { id: value.id, sector, size };
}

export function parseSpiceReading(value: unknown, now = Date.now()): SpiceReading {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard spice response");
  const observed = typeof value.observedAt === "string" ? Date.parse(value.observedAt) : Number.NaN;
  const observedAt = Number.isFinite(observed) ? observed : now;
  if (value.spice === null) return { observedAt, fields: [] };
  if (!record(value.spice) || !Array.isArray(value.spice.fields)) throw new Error("Invalid dashboard spice fields");
  const fields = value.spice.fields.slice(0, MAX_FIELDS).map(field).filter((entry): entry is SpiceField => entry !== null);
  return { observedAt, fields };
}

/** No cache: the spice alerter reads it every two minutes and the dashboard already shares one reading. */
export class DashboardSpiceClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/spice", base);
  }

  public async getSpice(): Promise<SpiceReading> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (!response.ok) throw new Error(`Dashboard spice fields unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard spice response too large");
      return parseSpiceReading(JSON.parse(body.toString("utf8")), this.now());
    });
  }
}
