import { dashboardRequest } from "./dashboardRequest.js";
import type { BotStatsSections } from "../../database/stats/BotStatsRepository.js";

/**
 * Sends the bot's counts to the dashboard's staff dashboards (`POST /api/v1/bot/stats`, Bearer `DASHBOARD_API_TOKEN`).
 * Numbers only: never guild, channel, member or message data.
 */
export interface BotStats extends BotStatsSections {
  version: string;
  collectedAt: string;
  members: { total: number; online: number | null } | null;
}

export class DashboardStatsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/stats", base);
  }

  public async send(stats: BotStats): Promise<void> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(stats),
    }, async (response) => {
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) throw new StatsUnsupportedError();
      if (!response.ok) throw new Error(`Dashboard refused the bot stats (HTTP ${response.status})`);
    });
  }
}

/** A dashboard older than 2.0.24 has no stats route; the bot stops sending until it restarts. */
export class StatsUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no bot stats feed (older than 2.0.24)");
  }
}
