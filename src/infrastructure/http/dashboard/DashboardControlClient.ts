import { readBoundedBody } from "../readBoundedBody.js";

/** One module as the bot reports it: set up from its environment, and running right now (set up and not paused). */
export interface BotModuleReport {
  id: string;
  configured: boolean;
  running: boolean;
}

/** What the bot sends on each switch check (`POST /api/v1/bot/control`). Module ids and flags only. */
export interface BotControlReport {
  version: string;
  appliedRevision: number;
  modules: BotModuleReport[];
}

/** The switches staff set on the portal's Discord bot page. */
export interface BotControlAnswer {
  revision: number;
  updatedAt: string | null;
  paused: string[];
}

const MAX_RESPONSE_BYTES = 8 * 1024;
const MAX_PAUSED = 40;
const MODULE_ID = /^[a-z][a-z0-9-]{0,39}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function parseControlAnswer(value: unknown): BotControlAnswer {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard control response");
  const { revision, updatedAt, paused } = value;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid dashboard control response");
  if (updatedAt !== null && (typeof updatedAt !== "string" || Number.isNaN(Date.parse(updatedAt)))) throw new Error("Invalid dashboard control response");
  if (!Array.isArray(paused)) throw new Error("Invalid dashboard control response");
  return {
    revision,
    updatedAt,
    paused: [...new Set(paused.slice(0, MAX_PAUSED).filter((id): id is string => typeof id === "string" && MODULE_ID.test(id)))],
  };
}

/** An older dashboard has no control route; the bot stops asking until it restarts and keeps its saved switches. */
export class ControlUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no bot module switches (older than 2.0.40)");
  }
}

/**
 * Asks the dashboard which modules staff paused on its Discord bot page, sending the bot's module report with it.
 * The bot pulls; the dashboard never calls the bot (Bearer `DASHBOARD_API_TOKEN`).
 */
export class DashboardControlClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/control", base);
  }

  public async exchange(report: BotControlReport): Promise<BotControlAnswer> {
    const response = await this.fetcher(this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(report),
    });
    if (response.status === 404) {
      await response.arrayBuffer().catch(() => undefined);
      throw new ControlUnsupportedError();
    }
    if (!response.ok) {
      await response.arrayBuffer().catch(() => undefined);
      throw new Error(`Dashboard module switches unavailable (HTTP ${response.status})`);
    }
    const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard control response too large");
    return parseControlAnswer(JSON.parse(body.toString("utf8")));
  }
}
