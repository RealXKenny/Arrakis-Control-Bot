import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Bounties paid out in the last day (`GET /api/v1/bot/bounty-claims`, Bearer `DASHBOARD_API_TOKEN`, #73), oldest
 * first, for the public "bounty claimed" posts. The dashboard sends character names only and never the poster; an older
 * dashboard answers 404 and one without Redis 503, both of which throw so the poster just tries again next minute.
 */
export interface BountyClaim {
  id: string;
  targetName: string;
  /** The killer's character name as the game recorded it, or null when the game did not name them. */
  hunterName: string | null;
  /** Whole Solaris as a decimal string. */
  amount: string;
  claimedAt: number;
}

export interface BountyClaimsReading {
  claims: BountyClaim[];
  /** The dashboard's bounty board, or null when the dashboard has no public URL. */
  url: string | null;
}

const MAX_RESPONSE_BYTES = 64_000;
const MAX_CLAIMS = 25;
const ID = /^bt_[a-f0-9]{32}$/;
const AMOUNT = /^[1-9]\d{0,14}$/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** One-line name: control characters folded to spaces, at most 64 characters. */
function name(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = [...value.replace(/\p{Cc}/gu, " ").trim()].slice(0, 64).join("");
  return cleaned || null;
}

function claim(value: unknown): BountyClaim | null {
  if (!record(value) || typeof value.id !== "string" || !ID.test(value.id)) return null;
  if (typeof value.amount !== "string" || !AMOUNT.test(value.amount)) return null;
  const targetName = name(value.targetName);
  const claimedAt = typeof value.claimedAt === "string" ? Date.parse(value.claimedAt) : Number.NaN;
  if (!targetName || !Number.isFinite(claimedAt)) return null;
  return { id: value.id, targetName, hunterName: name(value.hunterName), amount: value.amount, claimedAt };
}

/** Malformed rows are dropped one by one; a malformed answer as a whole throws. */
export function parseBountyClaims(value: unknown, origin: string): BountyClaimsReading {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.claims)) throw new Error("Invalid dashboard bounty claims response");
  const claims = value.claims.slice(0, MAX_CLAIMS).map(claim).filter((entry): entry is BountyClaim => entry !== null);
  let url: string | null = null;
  if (typeof value.url === "string") {
    try {
      // Only a link to the configured dashboard is ever posted.
      if (new URL(value.url).origin === origin) url = new URL(value.url).toString();
    } catch {
      url = null;
    }
  }
  return { claims, url };
}

/** No cache: the poster reads it once a minute on shard 0. */
export class DashboardBountyClaimsClient {
  private readonly endpoint: URL;
  private readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/bounty-claims", base);
    this.origin = base.origin;
  }

  public async getClaims(): Promise<BountyClaimsReading> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (!response.ok) throw new Error(`Dashboard bounty claims unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard bounty claims response too large");
      return parseBountyClaims(JSON.parse(body.toString("utf8")), this.origin);
    });
  }
}
