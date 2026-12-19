import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Asks the dashboard where the member's own character is (`GET /api/v1/bot/whereami`, Bearer `DASHBOARD_API_TOKEN`)
 * for `/whereami` (#113). The bot only ever asks for the member who ran the command; the dashboard finds the character
 * through the game link, checks it again after reading the game server, and answers only while the character is online
 * or logged out at most 15 minutes ago. The position is the game's stored one, up to about a minute old.
 */
export const WHEREAMI_MAPS = ["HaggaBasin", "DeepDesert", "PolarSink", "Arrakeen", "HarkoVillage"] as const;
export type WhereamiMap = (typeof WHEREAMI_MAPS)[number];

export type WhereamiPlace =
  | { kind: "region" | "near" | "hub"; name: string }
  | { kind: "sector"; name: string; pvp: boolean };

export type Whereami =
  | {
    status: "ok";
    online: boolean;
    lastSeenAt: number | null;
    /** Null for a place the dashboard does not draw (a dungeon or instance). */
    map: WhereamiMap | null;
    mapLabel: string | null;
    place: WhereamiPlace | null;
    /** World units (centimetres). */
    position: { x: number; y: number; z: number };
    url: string;
  }
  | { status: "offline"; lastSeenAt: number | null }
  | { status: "unlinked" | "unavailable" | "disabled" | "limited" };

const MAX_RESPONSE_BYTES = 8_000;
const SNOWFLAKE = /^\d{15,25}$/;
/** Larger than any of the game's maps (the Deep Desert grid is about 2,430,000 units across). */
const WORLD_LIMIT = 10_000_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const time = (value: unknown): number | null => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null);
const coordinate = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= WORLD_LIMIT ? Math.round(value) : null;
/** Names come from the dashboard's own map data; anything unexpected is dropped rather than shown. */
const name = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max ? value.trim() : null;

function parsePlace(value: unknown): WhereamiPlace | null {
  if (!record(value)) return null;
  const placeName = name(value.name, 80);
  if (!placeName) return null;
  if (value.kind === "sector") return /^[A-I][1-9]$/.test(placeName) ? { kind: "sector", name: placeName, pvp: value.pvp === true } : null;
  if (value.kind === "region" || value.kind === "near" || value.kind === "hub") return { kind: value.kind, name: placeName };
  return null;
}

/** Links only ever point back at the dashboard the bot is configured for; anything else becomes the live map root. */
function mapUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      if (new URL(value).origin === origin) return new URL(value).toString();
    } catch {
      // Keep the default link.
    }
  }
  return `${origin}/map`;
}

export function parseWhereami(value: unknown, origin: string): Whereami {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard whereami response");
  if (value.status === "unlinked" || value.status === "unavailable" || value.status === "disabled" || value.status === "limited") return { status: value.status };
  if (value.status === "offline") return { status: "offline", lastSeenAt: time(value.lastSeenAt) };
  if (value.ok !== true || value.status !== "ok" || typeof value.online !== "boolean" || !record(value.position)) throw new Error("Invalid dashboard whereami response");
  const [x, y, z] = [value.position.x, value.position.y, value.position.z].map(coordinate);
  if (x === null || y === null || z === null) throw new Error("Invalid dashboard whereami response");
  const map = (WHEREAMI_MAPS as readonly unknown[]).includes(value.map) ? value.map as WhereamiMap : null;
  return {
    status: "ok",
    online: value.online,
    lastSeenAt: time(value.lastSeenAt),
    map,
    mapLabel: map ? name(value.mapLabel, 40) : null,
    place: map ? parsePlace(value.place) : null,
    position: { x: x!, y: y!, z: z! },
    url: mapUrl(value.url, origin),
  };
}

export class DashboardWhereamiClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/whereami", base);
    this.origin = base.origin;
  }

  /**
   * The member's own character's position. A dashboard without the route (older than 2.1.1) answers 404, which reads
   * as unavailable; 429 is the dashboard's per-member budget (4 a minute).
   */
  public async whereami(member: { userId: string; guildId: string; username: string; roleIds: readonly string[] }): Promise<Whereami> {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard whereami lookup");
    const url = new URL(this.endpoint);
    url.searchParams.set("userId", member.userId);
    url.searchParams.set("guildId", member.guildId);
    url.searchParams.set("username", member.username.slice(0, 100));
    url.searchParams.set("roles", member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50).join(","));
    return dashboardRequest(this.fetcher, url, {
      // Two link checks and two game-server reads of up to 6 s each on the dashboard side.
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (response.status === 429 || response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard whereami unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard whereami response too large");
      return parseWhereami(JSON.parse(body.toString("utf8")), this.origin);
    });
  }
}
