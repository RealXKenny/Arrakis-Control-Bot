import { dashboardRequest } from "./dashboardRequest.js";
/**
 * Sends Discord moderation actions to the dashboard's member timelines (`POST /api/v1/bot/moderation-events`, Bearer
 * `DASHBOARD_API_TOKEN`). Only what staff need on a member's history: who, what, when, why. Never message content.
 */
export type ModerationAction = "ban" | "unban" | "kick" | "timeout" | "timeout-lifted" | "automod-block";

export interface ModerationEvent {
  /** Discord's audit log entry id, so the dashboard keeps each action once. */
  id: string;
  action: ModerationAction;
  targetId: string;
  targetName: string | null;
  moderatorId: string | null;
  moderatorName: string | null;
  /** True when the bot itself carried the action out (slash commands, the honeypot, AutoMod rules it manages). */
  viaBot: boolean;
  reason: string | null;
  /** Timeout end, ISO. */
  until: string | null;
  at: string;
}

export class DashboardModerationClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/moderation-events", base);
  }

  public async send(events: readonly ModerationEvent[]): Promise<void> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ events }),
    }, async (response) => {
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) throw new ModerationFeedUnsupportedError();
      if (!response.ok) throw new Error(`Dashboard refused the moderation events (HTTP ${response.status})`);
    });
  }
}

/** A dashboard older than 2.0.24 has no member timelines; the bot stops sending until it restarts. */
export class ModerationFeedUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no moderation events feed (older than 2.0.24)");
  }
}
