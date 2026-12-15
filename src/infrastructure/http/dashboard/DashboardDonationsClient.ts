import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the Ko-fi payments the dashboard received (`GET /api/v1/bot/donations`, Bearer `DASHBOARD_API_TOKEN`): the
 * last two days of payments, oldest first, and this month's totals. The dashboard keeps nothing personal from private
 * payments (`public: false` comes with no name, message or Discord id); an older dashboard answers 404.
 */
export type DonationKind = "tip" | "subscription" | "commission" | "shop";

export interface Donation {
  id: string;
  receivedAt: number;
  kind: DonationKind;
  /** Decimal text such as "5.00". */
  amount: string;
  currency: string;
  public: boolean;
  name: string | null;
  message: string | null;
  tier: string | null;
  firstPayment: boolean;
  discordUserId: string | null;
  /** Ko-fi's "Send test" payment. */
  test: boolean;
}

export interface DonationMonth {
  since: number;
  count: number;
  totals: Array<{ currency: string; amount: string }>;
}

export interface DonationReading {
  donations: Donation[];
  month: DonationMonth;
}

const MAX_RESPONSE_BYTES = 200_000;
const MAX_DONATIONS = 50;
const ID = /^[A-Za-z0-9-]{8,80}$/;
const AMOUNT = /^\d{1,9}(?:\.\d{1,2})?$/;
const CURRENCY = /^[A-Z]{3}$/;
const DISCORD_ID = /^\d{17,20}$/;
const KINDS = new Set<DonationKind>(["tip", "subscription", "commission", "shop"]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? [...value.trim()].slice(0, max).join("") : null);

function donation(value: unknown): Donation | null {
  if (!record(value) || typeof value.id !== "string" || !ID.test(value.id)) return null;
  if (typeof value.kind !== "string" || !KINDS.has(value.kind as DonationKind)) return null;
  if (typeof value.amount !== "string" || !AMOUNT.test(value.amount) || typeof value.currency !== "string" || !CURRENCY.test(value.currency)) return null;
  const receivedAt = typeof value.receivedAt === "string" ? Date.parse(value.receivedAt) : Number.NaN;
  if (!Number.isFinite(receivedAt)) return null;
  const isPublic = value.public === true;
  return {
    id: value.id,
    receivedAt,
    kind: value.kind as DonationKind,
    amount: value.amount,
    currency: value.currency,
    public: isPublic,
    // Trust the dashboard, but never show a private supporter even if an answer carried their details.
    name: isPublic ? text(value.name, 64) : null,
    message: isPublic ? text(value.message, 300) : null,
    tier: text(value.tier, 64),
    firstPayment: value.firstPayment === true,
    discordUserId: isPublic && typeof value.discordUserId === "string" && DISCORD_ID.test(value.discordUserId) ? value.discordUserId : null,
    test: value.test === true,
  };
}

function month(value: unknown): DonationMonth {
  if (!record(value) || !Array.isArray(value.totals)) throw new Error("Invalid dashboard donation totals");
  const since = typeof value.since === "string" ? Date.parse(value.since) : Number.NaN;
  const count = typeof value.count === "number" && Number.isInteger(value.count) && value.count >= 0 ? value.count : 0;
  const totals = value.totals.flatMap((entry) =>
    record(entry) && typeof entry.currency === "string" && CURRENCY.test(entry.currency) && typeof entry.amount === "string" && /^\d{1,12}\.\d{2}$/.test(entry.amount)
      ? [{ currency: entry.currency, amount: entry.amount }]
      : []);
  return { since: Number.isFinite(since) ? since : 0, count, totals: totals.slice(0, 10) };
}

export function parseDonationReading(value: unknown): DonationReading {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.donations)) throw new Error("Invalid dashboard donations response");
  const donations = value.donations.slice(0, MAX_DONATIONS).map(donation).filter((entry): entry is Donation => entry !== null);
  return { donations, month: month(value.month) };
}

/** No cache: the thank-you poster reads it once a minute. */
export class DashboardDonationsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/donations", base);
  }

  public async getDonations(): Promise<DonationReading> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
    }, async (response) => {
      if (!response.ok) throw new Error(`Dashboard donations unavailable (HTTP ${response.status})`);
      const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard donations response too large");
      return parseDonationReading(JSON.parse(body.toString("utf8")));
    });
  }
}
