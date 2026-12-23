import type { DeskMessage } from "../../../modules/tickets/desk/deskMessage.js";
import { dashboardRequest } from "./dashboardRequest.js";

/**
 * Sends a closed ticket's transcript to the dashboard (#78, `POST /api/v1/bot/ticket-transcripts`, Bearer
 * `DASHBOARD_API_TOKEN`). The dashboard keeps it for its `TICKET_TRANSCRIPT_RETENTION_DAYS` and shows it only to the
 * ticket's opener and staff; the archive post then links to the returned page instead of attaching the text.
 * Sending the same ticket again replaces it, so a repeat after a lost answer is harmless.
 */
interface TicketTranscriptPayload {
  ticketId: number;
  openerId: string;
  category: string;
  subject: string;
  openedAt: string;
  closedAt: string;
  closedBy: string | null;
  claimedBy: string | null;
  messageCount: number;
  transcript: string;
  /** The same conversation as separate messages, for the dashboard's Discord-style view. Older dashboards ignore it. */
  messages?: DeskMessage[];
}

interface StoredTicketTranscript {
  /** The dashboard page for the transcript. */
  url: string;
  /** When the dashboard will remove it. */
  expiresAt: string;
}

/** Largest transcript the dashboard takes, in UTF-8 bytes; larger ones stay a file attachment. */
const MAX_DASHBOARD_TRANSCRIPT_BYTES = 7_000_000;

class DashboardTicketTranscriptsClient {
  private readonly endpoint: URL;
  private readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/ticket-transcripts", base);
    this.origin = base.origin;
  }

  /** Resolves with the page link once the dashboard stored the transcript. */
  public async send(payload: TicketTranscriptPayload): Promise<StoredTicketTranscript> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    }, async (response) => {
      if (response.status === 404) {
        await response.arrayBuffer().catch(() => undefined);
        throw new TicketTranscriptsUnsupportedError();
      }
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        throw new Error(`Dashboard refused the ticket transcript (HTTP ${response.status})`);
      }
      return this.parse(await response.json());
    });
  }

  /** The link must be an https page on the dashboard itself, so the archive button can never point elsewhere. */
  private parse(body: unknown): StoredTicketTranscript {
    const value = body as { ok?: unknown; url?: unknown; expiresAt?: unknown } | null;
    if (!value || value.ok !== true || typeof value.url !== "string" || typeof value.expiresAt !== "string") {
      throw new Error("Dashboard answered an unreadable ticket transcript response");
    }
    const url = new URL(value.url, this.origin);
    if (url.origin !== this.origin || !/^\/tickets\/\d+\/transcript$/.test(url.pathname) || Number.isNaN(Date.parse(value.expiresAt))) {
      throw new Error("Dashboard answered a ticket transcript link outside the dashboard");
    }
    return { url: url.toString(), expiresAt: value.expiresAt };
  }
}

/** A dashboard older than 2.1.1 has no transcript store; the archive post attaches the file as before. */
class TicketTranscriptsUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no ticket transcript store (older than 2.1.1)");
  }
}

export { DashboardTicketTranscriptsClient, MAX_DASHBOARD_TRANSCRIPT_BYTES, TicketTranscriptsUnsupportedError };
export type { StoredTicketTranscript, TicketTranscriptPayload };
