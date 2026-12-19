import { dashboardRequest } from "./dashboardRequest.js";
/**
 * Sends Discord moderation actions to the dashboard's member timelines (`POST /api/v1/bot/moderation-events`, Bearer
 * `DASHBOARD_API_TOKEN`). Only what staff need on a member's history: who, what, when, why. Never message content.
 */
export type ModerationAction = "ban" | "unban" | "kick" | "timeout" | "timeout-lifted" | "automod-block" | "warn" | "warning-removed";

/** Actions a dashboard older than 2.1.1 does not know; it refuses a batch that holds one (HTTP 400). */
export const WARNING_ACTIONS: ReadonlySet<ModerationAction> = new Set(["warn", "warning-removed"]);

export interface ModerationEvent {
  /** Discord's audit log entry id (or the command's interaction id for warnings), so the dashboard keeps each action once. */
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
      if (response.status === 400) throw new ModerationEventsRejectedError();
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

/** The dashboard refused the batch as invalid (HTTP 400): an older dashboard that does not know warnings yet. */
export class ModerationEventsRejectedError extends Error {
  public constructor() {
    super("The dashboard refused the moderation events as invalid");
  }
}
