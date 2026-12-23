import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Discord DM settings (#85), shared with the dashboard's notification settings (`POST /api/v1/bot/dm-settings`,
 * Bearer `DASHBOARD_API_TOKEN`). The dashboard owns the setting: it keeps the list of kinds a member turned off and
 * leaves muted members out of the reminders feed, so every DM the bot sends from that feed already respects it.
 *
 * The kinds are a mute layer only. Turning a kind on never starts DMs a member did not ask for (upkeep DMs still need
 * `/base alerts on`, market DMs a price alert on the watchlist).
 */
export const DM_KINDS = ["upkeep", "market", "reminders", "storm", "events", "friends", "weekly"] as const;
export type DmKind = (typeof DM_KINDS)[number];

export type DmSettings =
  | { status: "ok"; kinds: DmKind[]; off: DmKind[]; snoozed?: Partial<Record<DmKind, string>> }
  | { status: "unavailable" | "limited" };

const MAX_RESPONSE_BYTES = 4_000;
const SNOWFLAKE = /^\d{15,25}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isKind = (value: unknown): value is DmKind => typeof value === "string" && (DM_KINDS as readonly string[]).includes(value);

/** Known kinds once each, in the fixed order. Kinds this bot does not know yet (a newer dashboard) are left out. */
export function knownDmKinds(value: readonly unknown[]): DmKind[] {
  const wanted = new Set(value.filter(isKind));
  return DM_KINDS.filter((kind) => wanted.has(kind));
}

/**
 * Reads the dashboard's answer. `unavailable` covers a dashboard without the settings store (or without Redis); a
 * malformed answer throws, so a broken dashboard is logged instead of being shown as "everything on".
 */
export function parseDmSettings(value: unknown): DmSettings {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard DM settings response");
  if (value.status === "unavailable" || value.status === "limited") return { status: value.status };
  if (value.ok !== true || value.status !== "ok" || !Array.isArray(value.kinds) || !Array.isArray(value.off) || value.kinds.length > 32 || value.off.length > 32) {
    throw new Error("Invalid dashboard DM settings response");
  }
  const kinds = knownDmKinds(value.kinds);
  const snoozed = record(value.snoozed)
    ? Object.fromEntries(Object.entries(value.snoozed).filter(([kind, until]) => isKind(kind) && typeof until === "string" && Number.isFinite(Date.parse(until))))
    : {};
  return { status: "ok", kinds: kinds.length ? kinds : [...DM_KINDS], off: knownDmKinds(value.off), ...(Object.keys(snoozed).length ? { snoozed } : {}) };
}

export class DashboardDmSettingsClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/dm-settings", base);
    this.origin = base.origin;
  }

  /** The dashboard page where the same switches live (the notification settings card on the inbox). */
  public get settingsUrl(): string {
    return `${this.origin}/inbox#discord-dms`;
  }

  /** Reads the member's DM settings. Only ever for the member who acted. */
  public status(userId: string): Promise<DmSettings> {
    return this.request({ userId, action: "status" });
  }

  /**
   * Replaces the member's list of muted kinds. The whole list is sent (not a toggle), so pressing the same button
   * twice, or on two devices, ends in the same state instead of flipping it back.
   */
  public set(userId: string, off: readonly DmKind[]): Promise<DmSettings> {
    return this.request({ userId, action: "set", off: knownDmKinds(off) });
  }

  /** Holds one kind back for a week (`days: 7`) or wakes it (`days: 0`). An older dashboard reads as unavailable. */
  public snooze(userId: string, kind: DmKind, days: 0 | 7): Promise<DmSettings> {
    return this.request({ userId, action: "snooze", kind, days });
  }

  private request(body: { userId: string; action: "status" | "set" | "snooze"; off?: DmKind[]; kind?: DmKind; days?: 0 | 7 }): Promise<DmSettings> {
    if (!SNOWFLAKE.test(body.userId)) throw new Error("Invalid member for the dashboard DM settings");
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, async (response) => {
      // An older dashboard without the route answers 404, which reads as unavailable rather than an error.
      if (response.status === 429 || response.status === 404 || (response.status === 400 && body.action === "snooze")) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard DM settings unavailable (HTTP ${response.status})`);
      }
      const text = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard DM settings response too large");
      return parseDmSettings(JSON.parse(text.toString("utf8")));
    });
  }
}
