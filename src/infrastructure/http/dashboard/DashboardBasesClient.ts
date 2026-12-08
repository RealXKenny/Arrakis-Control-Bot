import { readBoundedBody } from "../readBoundedBody";

/**
 * Reads one member's bases from the dashboard (`GET /api/v1/bot/bases`, Bearer `DASHBOARD_API_TOKEN`) for `/base`:
 * water, generator fuel and the estimated time left, from the same readings as the dashboard's Upkeep page. The bot
 * only ever asks for the member who ran the command; the dashboard finds their character through the game link.
 */
export interface MemberBase {
  name: string;
  owned: boolean;
  waterPercent: number | null;
  waterEmptyAt: number | null;
  waterAlertAt: number | null;
  waterAlertPercent: number;
  generatorRunsOutAt: number | null;
}

export type MemberBases =
  | { status: "ok"; observedAt: number; limited: boolean; bases: MemberBase[]; url: string }
  | { status: "unlinked" | "unavailable" | "limited" };

const MAX_RESPONSE_BYTES = 64_000;
const SNOWFLAKE = /^\d{15,25}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const time = (value: unknown): number | null => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
const percent = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null;

export function parseMemberBases(value: unknown, origin: string): MemberBases {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard bases response");
  if (value.status === "unlinked" || value.status === "unavailable" || value.status === "limited") return { status: value.status };
  if (value.ok !== true || value.status !== "ok" || !Array.isArray(value.bases) || value.bases.length > 50) throw new Error("Invalid dashboard bases response");
  const observedAt = time(value.observedAt);
  if (observedAt === null) throw new Error("Invalid dashboard bases response");
  const bases: MemberBase[] = [];
  for (const entry of value.bases) {
    if (!record(entry) || typeof entry.name !== "string" || entry.name.length < 1 || entry.name.length > 120) continue;
    bases.push({
      name: entry.name,
      owned: entry.owned === true,
      waterPercent: percent(entry.waterPercent),
      waterEmptyAt: time(entry.waterEmptyAt),
      waterAlertAt: time(entry.waterAlertAt),
      waterAlertPercent: percent(entry.waterAlertPercent) ?? 10,
      generatorRunsOutAt: time(entry.generatorRunsOutAt),
    });
  }
  let url = `${origin}/upkeep`;
  if (typeof value.url === "string") {
    try {
      // Links only ever point back at the dashboard the bot is configured for.
      if (new URL(value.url).origin === origin) url = new URL(value.url).toString();
    } catch {
      // Keep the default link.
    }
  }
  return { status: "ok", observedAt, limited: value.limited === true, bases, url };
}

export class DashboardBasesClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/bases", base);
    this.origin = base.origin;
  }

  public async getBases(member: { userId: string; guildId: string; username: string; roleIds: readonly string[] }): Promise<MemberBases> {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard bases lookup");
    const url = new URL(this.endpoint);
    url.searchParams.set("userId", member.userId);
    url.searchParams.set("guildId", member.guildId);
    url.searchParams.set("username", member.username.slice(0, 100));
    url.searchParams.set("roles", member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50).join(","));
    const response = await this.fetcher(url, {
      // A fresh reading asks the game server for every base, so give it a little longer than the other feeds.
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    });
    if (response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      return { status: "limited" };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Dashboard bases unavailable (HTTP ${response.status})`);
    }
    const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard bases response too large");
    return parseMemberBases(JSON.parse(body.toString("utf8")), this.origin);
  }
}
