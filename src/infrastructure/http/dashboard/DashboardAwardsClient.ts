import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** Community awards on the dashboard (`POST /api/v1/bot/awards`), shared by `/award` and the `/awards` page. */
export interface Award {
  id: string;
  title: string;
  open: boolean;
  mine: string | null;
  results: Array<{ name: string; votes: number }> | null;
}

export type AwardInput = { action: "list" } | { action: "vote"; id: string; name: string };
export type AwardsAnswer =
  | { status: "ok"; awards: Award[] }
  | { status: "refused"; message: string }
  | { status: "limited" | "unavailable" };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

export function parseAwardsAnswer(value: unknown): AwardsAnswer {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard awards response");
  if (value.status === "refused" && text(value.message, 200)) return { status: "refused", message: value.message };
  if (value.status !== "ok" || !Array.isArray(value.awards) || value.awards.length > 20) throw new Error("Invalid dashboard awards response");
  const awards = value.awards.filter((award): award is Award & Record<string, unknown> => record(award)
    && text(award.id, 8) && text(award.title, 80) && typeof award.open === "boolean" && (award.mine === null || text(award.mine, 60))
    && (award.results === null || (Array.isArray(award.results) && award.results.every((result) => record(result) && text(result.name, 60) && typeof result.votes === "number"))));
  return { status: "ok", awards };
}

export class DashboardAwardsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/awards", base);
  }

  public async run(member: { userId: string; username: string }, input: AwardInput): Promise<AwardsAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ userId: member.userId, username: member.username.slice(0, 100), input }),
    }, async (response) => {
      // An older dashboard without the route answers 404, which reads as unavailable.
      if (response.status === 429 || response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard awards unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, 64_000, "Dashboard awards response too large");
      return parseAwardsAnswer(JSON.parse(body.toString("utf8")));
    });
  }
}
