import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Sends the dashboard a snapshot of a community poll (`POST /api/v1/bot/polls`, Bearer `DASHBOARD_API_TOKEN`, #104),
 * which the Community events page shows. The bot keeps the votes; the snapshot carries only the question, the answers
 * with their vote counts, the role's name, the times and the Discord link, never who voted.
 */
export interface PollSnapshot {
  id: number;
  question: string;
  options: Array<{ label: string; votes: number }>;
  role: string | null;
  status: "open" | "closed";
  createdAt: string;
  endsAt: string;
  closedAt: string | null;
  url: string;
}

/** The dashboard does not have the route yet (older than 2.1.1); the bot stops sending until it restarts. */
export class PollsUnsupportedError extends Error {
  public constructor() {
    super("The dashboard does not accept community polls yet (needs dashboard 2.1.1).");
    this.name = "PollsUnsupportedError";
  }
}

const SNOWFLAKE = /^\d{15,25}$/;

export class DashboardPollsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/polls", base);
  }

  /** True when the dashboard kept it; false when it ignored it (another server, or an older snapshot of a closed poll). */
  public async report(guildId: string, poll: PollSnapshot): Promise<boolean> {
    if (!SNOWFLAKE.test(guildId)) throw new Error("Invalid guild for the dashboard poll report");
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ guildId, poll }),
    }, async (response) => {
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        throw new PollsUnsupportedError();
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard polls unavailable (HTTP ${response.status})`);
      }
      const raw = await readBoundedBody(response, 4_000, "Dashboard polls response too large");
      const body = JSON.parse(raw.toString("utf8")) as { ok?: unknown; apiVersion?: unknown; saved?: unknown } | null;
      if (body?.apiVersion !== "1" || typeof body.saved !== "boolean") throw new Error("Invalid dashboard polls response");
      return body.saved;
    });
  }
}
