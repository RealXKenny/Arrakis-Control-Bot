import { dashboardRequest } from "./dashboardRequest.js";
import type { PlayerReport, PlayerReportOutcome } from "../../database/tickets/PlayerReportRepository.js";

/**
 * Sends a reviewed player report to the dashboard's audit log (`POST /api/v1/bot/player-reports`, Bearer
 * `DASHBOARD_API_TOKEN`). Only the verdict and who was involved: never the report text, evidence or the ticket's
 * messages. The dashboard keeps each report id once, so a repeat after a lost answer is harmless.
 */
interface PlayerReportVerdictPayload {
  /** `ticket-<id>`: stable, so the dashboard records each report once. */
  id: string;
  ticketId: number;
  reporterId: string;
  reportedName: string;
  reportedUserId: string | null;
  outcome: PlayerReportOutcome;
  moderatorId: string;
  moderatorName: string | null;
  note: string | null;
  openedAt: string;
  resolvedAt: string;
}

function playerReportPayload(report: PlayerReport): PlayerReportVerdictPayload | null {
  if (!report.outcome || !report.resolvedBy || !report.resolvedAt) return null;
  return {
    id: `ticket-${report.ticketId}`,
    ticketId: report.ticketId,
    reporterId: report.reporterId,
    reportedName: report.reportedName,
    reportedUserId: report.reportedUserId,
    outcome: report.outcome,
    moderatorId: report.resolvedBy,
    moderatorName: report.resolvedByName,
    note: report.note,
    openedAt: report.createdAt.toISOString(),
    resolvedAt: report.resolvedAt.toISOString(),
  };
}

class DashboardPlayerReportsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/player-reports", base);
  }

  /** Resolves when the dashboard stored the verdict (or already had it). */
  public async send(report: PlayerReportVerdictPayload): Promise<void> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(report),
    }, async (response) => {
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) throw new PlayerReportsUnsupportedError();
      if (!response.ok) throw new Error(`Dashboard refused the player report (HTTP ${response.status})`);
    });
  }
}

/** A dashboard older than 2.0.36 has no player report log; the verdict stays recorded in Discord and PostgreSQL. */
class PlayerReportsUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no player report log (older than 2.0.36)");
  }
}

export { DashboardPlayerReportsClient, PlayerReportsUnsupportedError, playerReportPayload };
export type { PlayerReportVerdictPayload };
