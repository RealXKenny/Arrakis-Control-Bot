import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** The dashboard's three staff tiers, each with the Discord role IDs that grant it (`GET /api/v1/bot/staff-roles`). */
export interface DashboardStaffRoles {
  owner: string[];
  administrator: string[];
  moderator: string[];
}

const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_ROLES_PER_TIER = 20;
const SNOWFLAKE = /^\d{15,25}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function roleIds(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("Invalid dashboard staff roles response");
  return value.slice(0, MAX_ROLES_PER_TIER).filter((id): id is string => typeof id === "string" && SNOWFLAKE.test(id));
}

export function parseStaffRoles(value: unknown): DashboardStaffRoles {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !record(value.tiers)) throw new Error("Invalid dashboard staff roles response");
  return { owner: roleIds(value.tiers.owner), administrator: roleIds(value.tiers.administrator), moderator: roleIds(value.tiers.moderator) };
}

/** An older dashboard has no staff roles route; the startup check is skipped. */
export class StaffRolesUnsupportedError extends Error {
  public constructor() {
    super("The dashboard does not share its staff roles (older than this bot)");
  }
}

/** Reads which Discord roles give dashboard staff access, for the startup staff role check. Role IDs only, no people. */
export class DashboardStaffRolesClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/staff-roles", base);
  }

  public async getStaffRoles(): Promise<DashboardStaffRoles> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (response.status === 404) throw new StaffRolesUnsupportedError();
      if (!response.ok) throw new Error(`Dashboard staff roles unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard staff roles response too large");
      return parseStaffRoles(JSON.parse(body.toString("utf8")));
    });
  }
}
