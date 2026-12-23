import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** One module as the bot reports it: set up from its environment, and running right now (set up and not paused). */
export interface BotModuleReport {
  id: string;
  configured: boolean;
  running: boolean;
}

/** How a dashboard job went, sent back on the next check. */
export interface BotActionResult {
  id: string;
  ok: boolean;
  message: string;
}

/** What the bot sends on each check (`POST /api/v1/bot/control`). Module ids, flags, job outcomes and revisions only. */
export interface BotControlReport {
  version: string;
  appliedRevision: number;
  modules: BotModuleReport[];
  /** Only the primary shard runs dashboard jobs; the others never get any. */
  takesActions?: boolean;
  results?: BotActionResult[];
  /** Settings revision the bot started with, and the newest one it has saved for its next start. */
  settings?: { appliedRevision: number; savedRevision: number };
}

export const BOT_ACTION_TYPES = ["refresh-panel", "refresh-all-panels", "announce", "restart"] as const;
export type BotActionType = (typeof BOT_ACTION_TYPES)[number];

/** A job staff queued on the portal's Bot page. Each job is handed out once. */
export interface BotAction {
  id: string;
  type: BotActionType;
  params: Record<string, string>;
}

/** Channel and role overrides staff picked on the portal. They apply at the bot's next start. */
export interface BotSettingOverrides {
  revision: number;
  values: Record<string, string>;
}

/** The switches, settings and jobs from the portal's Discord bot page. */
export interface BotControlAnswer {
  revision: number;
  updatedAt: string | null;
  paused: string[];
  /** Null from a dashboard older than the settings page. */
  settings: BotSettingOverrides | null;
  actions: BotAction[];
}

/** The bot's server as the portal's pickers need it (`POST /api/v1/bot/guild`). Names and ids only. */
export interface BotGuildDirectory {
  guildId: string;
  channels: Array<{ id: string; name: string; type: "text" | "announcement" | "forum" | "voice" | "stage" | "category"; parentId: string | null; position: number }>;
  roles: Array<{ id: string; name: string; color: number; position: number; managed: boolean; elevated: boolean }>;
  panels: string[];
  settings: Array<{ key: string; kind: "channel" | "role" | "category" | "channels"; group: string; label: string; value: string | null }>;
}

const MAX_RESPONSE_BYTES = 32 * 1024;
/** The dashboard's limit for one announcement file. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_PAUSED = 40;
const MAX_ACTIONS = 5;
const MODULE_ID = /^[a-z][a-z0-9-]{0,39}$/;
const SETTING_KEY = /^[A-Z][A-Z0-9_]{0,60}_(?:CHANNEL|ROLE|CATEGORY)_IDS?$/;
/** One id, or a list of up to 25 for a list setting (#57). Which shape a key may hold is checked when it is applied. */
const SETTING_VALUE = /^\d{17,20}(?:,\d{17,20}){0,24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actionTypes = new Set<string>(BOT_ACTION_TYPES);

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
    settings: parseSettings(value.settings),
    actions: parseActions(value.actions),
  };
}

/** Keeps only channel/role/category keys with Discord ids; anything else from the dashboard is dropped. */
function parseSettings(value: unknown): BotSettingOverrides | null {
  if (!record(value)) return null;
  const { revision, values } = value;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || !record(values)) return null;
  const clean: Record<string, string> = {};
  for (const [key, id] of Object.entries(values)) {
    if (SETTING_KEY.test(key) && typeof id === "string" && SETTING_VALUE.test(id)) clean[key] = id;
  }
  return { revision, values: clean };
}

function parseActions(value: unknown): BotAction[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ACTIONS).flatMap((item): BotAction[] => {
    if (!record(item) || typeof item.id !== "string" || !UUID.test(item.id) || typeof item.type !== "string" || !actionTypes.has(item.type)) return [];
    const params: Record<string, string> = {};
    if (record(item.params)) for (const [key, param] of Object.entries(item.params)) if (typeof param === "string") params[key] = param;
    return [{ id: item.id, type: item.type as BotActionType, params }];
  });
}

/** The dashboard refused the directory's shape: an older one that doesn't know a newer kind of setting. */
export class DirectoryRejectedError extends Error {
  public constructor(public readonly status: number) {
    super(`Dashboard did not take the server directory (HTTP ${status})`);
  }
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
  private readonly guildEndpoint: URL;
  private readonly filesEndpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/control", base);
    this.guildEndpoint = new URL("/api/v1/bot/guild", base);
    this.filesEndpoint = new URL("/api/v1/bot/files", base);
  }

  /** Sends the server directory for the portal's pickers. Throws ControlUnsupportedError on an older dashboard. */
  public async sendDirectory(directory: BotGuildDirectory): Promise<void> {
    return dashboardRequest(this.fetcher, this.guildEndpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(directory),
    }, async (response) => {
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) throw new ControlUnsupportedError();
      if (response.status === 400 || response.status === 422) throw new DirectoryRejectedError(response.status);
      if (!response.ok) throw new Error(`Dashboard did not take the server directory (HTTP ${response.status})`);
    });
  }

  /** One file an announcement carries; null when the dashboard no longer has it. */
  public async file(id: string): Promise<Buffer | null> {
    return dashboardRequest(this.fetcher, this.filesEndpoint, {
      method: "POST",
      signal: AbortSignal.timeout(120_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/octet-stream" },
      body: JSON.stringify({ id }),
    }, async (response) => {
      if (response.status === 404) {
        await response.arrayBuffer().catch(() => undefined);
        return null;
      }
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        throw new Error(`Dashboard file unavailable (HTTP ${response.status})`);
      }
      return readBoundedBody(response, MAX_FILE_BYTES, "Dashboard file too large");
    });
  }

  public async exchange(report: BotControlReport): Promise<BotControlAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(report),
    }, async (response) => {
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
    });
  }
}
