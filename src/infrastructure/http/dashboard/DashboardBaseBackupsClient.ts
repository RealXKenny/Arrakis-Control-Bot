import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";
import type { BankMember } from "./DashboardBankClient.js";

/**
 * The dashboard's base backup import (`POST /api/v1/bot/base-backups`, Bearer `DASHBOARD_API_TOKEN`) for the Import
 * Base panel. The dashboard owns the converter, its learned pieces and every rule (fresh link check, storage placed
 * empty, five attempts a minute, three imports per member per UTC day shared with the website, one import per request
 * id); the bot only names the member who used the panel, passes the file they uploaded and shows the answer.
 */
export type BaseImportStatus = "imported" | "failed" | "unconfirmed" | "pending";

export interface BaseImportResult {
  record: { status: BaseImportStatus; name: string; message: string };
  warnings: string[];
  stats: { pieces: number; placeables: number; entries: number };
  url: string;
}

/** The dashboard said no, with its own member-facing reason (not linked, unknown pieces, daily limit...). */
export class BaseImportRefusedError extends Error {
  public constructor(
    public readonly code: string,
    public readonly reason: string,
    public readonly missing: string[] = [],
  ) {
    super(`Base import refused (${code})`);
  }
}

/** The dashboard could not answer (an older dashboard without the route, an outage, or a malformed reply). */
export class BaseImportUnavailableError extends Error {
  public constructor(public readonly reason: "unsupported" | "busy" | "failed") {
    super(`Base import unavailable (${reason})`);
  }
}

/** The dashboard and the website read at most 64 MiB. */
export const MAX_BASE_FILE_BYTES = 64 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 64_000;
/**
 * A conversion may first export the member's base from the Console to learn unknown pieces (minutes on a big base),
 * then import; Discord keeps the reply editable for 15 minutes.
 */
const TIMEOUT_MS = 10 * 60_000;
const SNOWFLAKE = /^\d{15,25}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z_]{1,40}$/;
const STATUSES = new Set<BaseImportStatus>(["imported", "failed", "unconfirmed", "pending"]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null);
/** Bounded text with control characters (line breaks included) folded to spaces, so one value stays on one line. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > max) return null;
  return [...value].map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? " " : char)).join("");
}

function invalid(): never {
  throw new Error("Invalid dashboard base import response");
}

function parseResult(body: Record<string, unknown>, origin: string): BaseImportResult {
  const entry = body.record;
  const stats = body.stats;
  if (!record(entry) || !record(stats) || !Array.isArray(body.warnings) || body.warnings.length > 20) return invalid();
  const name = text(entry.name, 200);
  const message = text(entry.message, 500);
  const pieces = count(stats.pieces);
  const placeables = count(stats.placeables);
  const entries = count(stats.entries);
  if (!STATUSES.has(entry.status as BaseImportStatus) || !name || !message || pieces === null || placeables === null || entries === null) return invalid();
  return {
    record: { status: entry.status as BaseImportStatus, name, message },
    warnings: body.warnings.map((warning) => text(warning, 40)).filter((warning): warning is string => warning !== null),
    stats: { pieces, placeables, entries },
    url: pageUrl(body.url, origin),
  };
}

/** A link to the dashboard's Base Backups page, only when it points at the configured dashboard. */
function pageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.origin === origin) return url.toString();
    } catch {
      // Keep the default link.
    }
  }
  return `${origin}/base-backups`;
}

function missingTypes(value: unknown): string[] {
  if (!record(value)) return [];
  const list = [...(Array.isArray(value.placeables) ? value.placeables : []), ...(Array.isArray(value.pieces) ? value.pieces : [])];
  return list.map((entry) => text(entry, 120)).filter((entry): entry is string => entry !== null).slice(0, 50);
}

export class DashboardBaseBackupsClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/base-backups", base);
    this.origin = base.origin;
  }

  /**
   * Imports a base download or base backup into the member's own linked character. Never retried: an import that was
   * not confirmed may still have reached the game, and the request id makes a repeat answer the earlier result.
   */
  public async importBase(member: BankMember, requestId: string, file: Record<string, unknown>): Promise<BaseImportResult> {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard base import");
    if (!UUID.test(requestId)) throw new Error("Invalid base import request id");
    const payload = JSON.stringify({
      userId: member.userId,
      guildId: member.guildId,
      username: member.username.slice(0, 100),
      roles: member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50),
      requestId,
      file,
    });
    if (Buffer.byteLength(payload) > MAX_BASE_FILE_BYTES) throw new BaseImportRefusedError("PAYLOAD_TOO_LARGE", "The file is larger than 64 MiB.");
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: payload,
    }, async (response) => {
      const raw = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard base import response too large");
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        body = null;
      }
      if (response.ok) {
        if (!record(body) || body.ok !== true || body.apiVersion !== "1" || body.status !== "ok") return invalid();
        return parseResult(body, this.origin);
      }
      // Only the import's own refusals carry `status: "refused"`; an older dashboard answers a plain 404 page.
      if (record(body) && body.status === "refused" && typeof body.code === "string" && CODE.test(body.code)) {
        throw new BaseImportRefusedError(body.code, text(body.error, 500) ?? "The dashboard refused this base.", missingTypes(body.missing));
      }
      if (response.status === 404) throw new BaseImportUnavailableError("unsupported");
      if (response.status === 429) throw new BaseImportRefusedError("RATE_LIMITED", "You are going too fast. Try again in a minute.");
      if (response.status === 503) throw new BaseImportUnavailableError("busy");
      throw new BaseImportUnavailableError("failed");
    });
  }
}
