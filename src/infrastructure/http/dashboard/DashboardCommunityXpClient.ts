import { readBoundedBody } from "../readBoundedBody.js";
import { dashboardRequest } from "./dashboardRequest.js";

/** Double XP boosts and level roles staff set on the dashboard's Discord bot page (#88). */
export interface CommunityXpSettings {
  revision: number;
  boosts: Array<{ id: string; startsAt: number; endsAt: number }>;
  levelRoles: Array<{ level: number; roleId: string }>;
}

const MAX_RESPONSE_BYTES = 16 * 1024;
const BOOST_ID = /^[A-Za-z0-9-]{1,40}$/;
const SNOWFLAKE = /^\d{17,20}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Anything unexpected throws, so a bad answer keeps the last settings instead of clearing roles. */
export function parseCommunityXp(value: unknown): CommunityXpSettings {
  const invalid = () => new Error("Invalid dashboard community XP response");
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !whole(value.revision) ||
      !Array.isArray(value.boosts) || value.boosts.length > 20 || !Array.isArray(value.levelRoles) || value.levelRoles.length > 25) {
    throw invalid();
  }
  return {
    revision: value.revision,
    boosts: value.boosts.map((entry: unknown) => {
      if (!record(entry) || typeof entry.id !== "string" || !BOOST_ID.test(entry.id) || !whole(entry.startsAt) || !whole(entry.endsAt) || entry.endsAt <= entry.startsAt) throw invalid();
      return { id: entry.id, startsAt: entry.startsAt, endsAt: entry.endsAt };
    }),
    levelRoles: value.levelRoles.map((entry: unknown) => {
      if (!record(entry) || !whole(entry.level) || entry.level < 1 || typeof entry.roleId !== "string" || !SNOWFLAKE.test(entry.roleId)) throw invalid();
      return { level: entry.level, roleId: entry.roleId };
    }),
  };
}

export class DashboardCommunityXpClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/community-xp", base);
  }

  /** Null from a dashboard older than the setting (2.1.2). */
  public async read(): Promise<CommunityXpSettings | null> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: "{}",
    }, async (response) => {
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        if (response.status === 404) return null;
        throw new Error(`Dashboard community XP unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard community XP response too large");
      return parseCommunityXp(JSON.parse(body.toString("utf8")));
    });
  }
}
