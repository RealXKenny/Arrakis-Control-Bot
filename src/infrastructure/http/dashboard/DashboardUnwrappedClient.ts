import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** The member's own year (`POST /api/v1/bot/unwrapped`) behind `/unwrapped`. */
export interface UnwrappedActor { userId: string; guildId: string; username: string; roles: string[] }
export type UnwrappedAnswer =
  | {
    status: "ok";
    year: number;
    character: string | null;
    dungeons: { records: number; dungeons: number; serverRecords: number } | null;
    solaris: { rank: number; of: number; balance: string } | null;
    levelFrom: string | null;
    levelTo: string | null;
    url: string;
  }
  | { status: "unlinked" | "disabled" | "limited" | "unavailable" };

export function parseUnwrapped(value: unknown): UnwrappedAnswer {
  const body = value as Record<string, unknown> | null;
  if (body?.apiVersion !== "1") throw new Error("Invalid dashboard year response");
  if (body.status === "unlinked" || body.status === "disabled") return { status: body.status };
  if (body.status !== "ok" || typeof body.year !== "number" || typeof body.url !== "string") return { status: "unavailable" };
  return body as unknown as UnwrappedAnswer;
}

export class DashboardUnwrappedClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/unwrapped", base);
  }

  public async read(actor: UnwrappedActor): Promise<UnwrappedAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(actor),
    }, async (response) => {
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      const body = await readBoundedBody(response, 16_000, "Dashboard year response too large");
      return parseUnwrapped(JSON.parse(body.toString("utf8")));
    });
  }
}
