import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** The shared lists on the dashboard (`POST /api/v1/bot/clubs`) behind `/build`, `/loan`, `/tournament` and `/clip`. */
export type ClubTool = "builds" | "loans" | "tournaments" | "clips";
export interface ClubRequest { tool: ClubTool; staff: boolean; input: Record<string, unknown> }
export type ClubAnswer =
  | { status: "ok"; title: string; lines: string[] }
  | { status: "refused"; message: string }
  | { status: "limited" | "unavailable" };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

export function parseClubAnswer(value: unknown): ClubAnswer {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard list response");
  if (value.status === "refused" && text(value.message, 200)) return { status: "refused", message: value.message };
  if (value.status !== "ok" || !text(value.title, 200) || !Array.isArray(value.lines) || value.lines.length > 80) throw new Error("Invalid dashboard list response");
  return { status: "ok", title: value.title, lines: value.lines.filter((line): line is string => text(line, 1000)) };
}

export class DashboardClubsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/clubs", base);
  }

  public async run(member: { userId: string; username: string }, request: ClubRequest): Promise<ClubAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ userId: member.userId, username: member.username.slice(0, 100), ...request }),
    }, async (response) => {
      // An older dashboard without the route answers 404, which reads as unavailable.
      if (response.status === 429 || response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard list unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, 128_000, "Dashboard list response too large");
      return parseClubAnswer(JSON.parse(body.toString("utf8")));
    });
  }
}
