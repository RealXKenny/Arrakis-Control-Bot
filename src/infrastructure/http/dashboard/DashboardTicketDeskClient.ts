import { readBoundedBody } from "../readBoundedBody.js";
import { dashboardRequest } from "./dashboardRequest.js";

/**
 * The dashboard's ticket desk (`POST /api/v1/bot/tickets`, Bearer `DASHBOARD_API_TOKEN`). The bot sends the ticket
 * list and the outcome of the jobs it finished, and gets back the jobs staff asked for on the dashboard.
 */
interface DeskTicket {
  id: number;
  status: "open" | "closed";
  category: string;
  subject: string;
  description: string;
  openerId: string;
  openerName: string;
  claimedBy: string | null;
  claimedByName: string | null;
  createdAt: string;
  closedAt: string | null;
  channelId: string | null;
  character: string | null;
  /** Roles that can see the ticket in Discord; the dashboard uses them for its own access check. */
  staffRoleIds: string[];
}

const DESK_ACTIONS = ["reply", "claim", "release", "close", "reopen"] as const;
type DeskActionType = (typeof DESK_ACTIONS)[number];

interface DeskAction {
  id: string;
  type: DeskActionType;
  ticketId: number;
  actorId: string;
  text: string | null;
}

interface DeskResult {
  id: string;
  ok: boolean;
  message: string;
}

interface DeskAnswer {
  actions: DeskAction[];
  /** True while a staff member has the desk open, so the bot asks again sooner. */
  watching: boolean;
}

const MAX_RESPONSE_BYTES = 128_000;
const ACTION_ID = /^[0-9a-f-]{36}$/;
const SNOWFLAKE = /^\d{17,20}$/;

function parseAction(value: unknown): DeskAction | null {
  const item = value as Partial<Record<keyof DeskAction, unknown>> | null;
  if (!item || typeof item.id !== "string" || !ACTION_ID.test(item.id)) return null;
  if (!DESK_ACTIONS.includes(item.type as DeskActionType)) return null;
  if (!Number.isSafeInteger(item.ticketId) || (item.ticketId as number) <= 0) return null;
  if (typeof item.actorId !== "string" || !SNOWFLAKE.test(item.actorId)) return null;
  return { id: item.id, type: item.type as DeskActionType, ticketId: item.ticketId as number, actorId: item.actorId, text: typeof item.text === "string" ? item.text.slice(0, 1_800) : null };
}

/** A dashboard without the ticket desk answers 404. */
class TicketDeskUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no ticket desk (older than 3.0.2)");
  }
}

class DashboardTicketDeskClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/tickets", base);
  }

  public async sync(tickets: DeskTicket[], results: DeskResult[]): Promise<DeskAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tickets, results }),
    }, async (response) => {
      if (response.status === 404) {
        await response.arrayBuffer().catch(() => undefined);
        throw new TicketDeskUnsupportedError();
      }
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        throw new Error(`Dashboard refused the ticket desk check (HTTP ${response.status})`);
      }
      const body = JSON.parse(String(await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard ticket desk response too large"))) as { ok?: unknown; actions?: unknown; watching?: unknown };
      if (body?.ok !== true || !Array.isArray(body.actions)) throw new Error("Invalid dashboard ticket desk response");
      return { actions: body.actions.slice(0, 20).map(parseAction).filter((action): action is DeskAction => action !== null), watching: body.watching === true };
    });
  }
}

export { DashboardTicketDeskClient, TicketDeskUnsupportedError };
export type { DeskAction, DeskAnswer, DeskResult, DeskTicket };
