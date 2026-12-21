import { bankPageUrl, parseBankItem, postBankRequest, type BankItem } from "./DashboardBankClient.js";

/**
 * Player trades on the dashboard (`POST /api/v1/bot/bank-trades`, Bearer `DASHBOARD_API_TOKEN`) for `/trade` (#68).
 * These are the same trades as the dashboard's bank page, between the same vaults, through the same trade service, so
 * every rule lives there: both sides are held in escrow, the partner answers by the one-time code (their confirmation),
 * the proposer accepts the exact revision they saw (theirs), and every step is a compare-and-set. The bot only names the
 * member who acted and shows the answer.
 *
 * Refusals and outages reuse the bank's errors (`BankRefusedError`, `BankUnavailableError`), because the route answers
 * exactly like `/api/v1/bot/bank`. Every field is validated before it reaches Discord, and Solaris stay decimal strings.
 */
export interface TradeMember {
  userId: string;
  guildId: string;
  username: string;
  /** The name the other member sees: the server nickname or Discord display name. */
  displayName: string;
}

export type TradeState = "offering" | "open" | "answering" | "answered" | "settling" | "completed" | "cancelling" | "cancelled";

export interface TradeLine {
  item: BankItem;
  quantity: number;
}

export interface TradeSide {
  solaris: string;
  items: TradeLine[];
}

/** One trade as the dashboard shows it to the member who asked (`youGive`/`youGet` are from their side). */
export interface Trade {
  id: string;
  rev: number;
  role: "proposer" | "partner";
  otherName: string | null;
  /** The one-time code, only for the proposer while the trade is still waiting for an answer. */
  code: string | null;
  state: TradeState;
  youGive: TradeSide;
  youGet: TradeSide | null;
  canAccept: boolean;
  canCancel: boolean;
  cancelledBy: "proposer" | "partner" | "expired" | "system" | null;
  failureCode: string | null;
  waitingOn: string | null;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
}

/** What a code offers, before the partner commits anything. `rev` is passed back with the answer. */
export interface TradePreview {
  id: string;
  rev: number;
  proposerName: string;
  youGet: TradeSide;
  expiresAt: number;
}

/** One side of an offer as the bot sends it: Solaris as a decimal string and vault lots from the member's own bank. */
export interface TradeOffer {
  solaris: string;
  items: Array<{ lot: string; quantity: number }>;
}

/** A change to a trade, and the Discord ID of the other member when the change is news for them (else null). */
export interface TradeChange {
  trade: Trade;
  notify: string | null;
  url: string;
}

const SNOWFLAKE = /^\d{15,25}$/;
const TRADE_ID = /^tr_[a-f0-9]{32}$/;
const TRADE_CODE = /^[A-Za-z0-9]{4,16}$/;
const SOLARIS = /^(0|[1-9]\d{0,13})$/;
const AMOUNT = /^\d{1,20}$/;
const LOT = /^[A-Za-z0-9_.:/&-]{1,200}$/;
const KEY = /^[A-Za-z0-9_.-]{8,64}$/;
const FAILURE = /^[A-Z_]{1,40}$/;
/** The dashboard's own line limit per side (`MAX_TRADE_LINES`); also caps what the bot reads back. */
export const MAX_TRADE_LINES = 10;
/** The dashboard lists at most 10 trades to Discord. */
const MAX_TRADES = 10;
const STATES = new Set<TradeState>(["offering", "open", "answering", "answered", "settling", "completed", "cancelling", "cancelled"]);
const CANCELLED_BY = new Set(["proposer", "partner", "expired", "system"]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const time = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
/** Bounded text with control characters folded to spaces, so a name stays on one line. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > max) return null;
  return [...value].map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? " " : char)).join("");
}

function invalid(): never {
  throw new Error("Invalid dashboard trade response");
}

function parseSide(value: unknown): TradeSide {
  if (!record(value) || typeof value.solaris !== "string" || !AMOUNT.test(value.solaris) || !Array.isArray(value.items) || value.items.length > MAX_TRADE_LINES) {
    return invalid();
  }
  const items: TradeLine[] = [];
  for (const line of value.items) {
    if (!record(line)) return invalid();
    const item = parseBankItem(line.item);
    const quantity = line.quantity;
    // A line the bot cannot read would hide part of what changes hands, so the whole answer is refused instead.
    if (!item || typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) return invalid();
    items.push({ item, quantity });
  }
  return { solaris: value.solaris, items };
}

export function parseTrade(value: unknown): Trade {
  if (!record(value)) return invalid();
  const rev = time(value.rev);
  const expiresAt = time(value.expiresAt);
  const createdAt = time(value.createdAt);
  const updatedAt = time(value.updatedAt);
  const state = value.state as TradeState;
  if (typeof value.id !== "string" || !TRADE_ID.test(value.id) || rev === null || (value.role !== "proposer" && value.role !== "partner") ||
      !STATES.has(state) || typeof value.canAccept !== "boolean" || typeof value.canCancel !== "boolean" ||
      expiresAt === null || createdAt === null || updatedAt === null) {
    return invalid();
  }
  return {
    id: value.id,
    rev,
    role: value.role,
    otherName: text(value.otherName, 100),
    code: typeof value.code === "string" && TRADE_CODE.test(value.code) ? value.code : null,
    state,
    youGive: parseSide(value.youGive),
    youGet: value.youGet === null || value.youGet === undefined ? null : parseSide(value.youGet),
    canAccept: value.canAccept,
    canCancel: value.canCancel,
    cancelledBy: typeof value.cancelledBy === "string" && CANCELLED_BY.has(value.cancelledBy) ? value.cancelledBy as Trade["cancelledBy"] : null,
    failureCode: typeof value.failureCode === "string" && FAILURE.test(value.failureCode) ? value.failureCode : null,
    waitingOn: typeof value.waitingOn === "string" && FAILURE.test(value.waitingOn) ? value.waitingOn : null,
    expiresAt,
    createdAt,
    updatedAt,
  };
}

export function parseTradePreview(value: unknown): TradePreview {
  if (!record(value)) return invalid();
  const rev = time(value.rev);
  const expiresAt = time(value.expiresAt);
  const proposerName = text(value.proposerName, 100);
  if (typeof value.id !== "string" || !TRADE_ID.test(value.id) || rev === null || expiresAt === null || !proposerName) return invalid();
  return { id: value.id, rev, proposerName, youGet: parseSide(value.youGet), expiresAt };
}

/** The other member's Discord ID, only when it is one; anything else is dropped rather than DMed. */
function notifyTarget(value: unknown): string | null {
  return typeof value === "string" && SNOWFLAKE.test(value) ? value : null;
}

export class DashboardTradeClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/bank-trades", base);
    this.origin = base.origin;
  }

  /** The member's most recent trades (at most 10), newest first. */
  public async list(member: TradeMember): Promise<{ trades: Trade[]; url: string }> {
    const body = await this.post({ ...this.memberFields(member), action: "list" }, 15_000);
    if (!Array.isArray(body.trades) || body.trades.length > MAX_TRADES) return invalid();
    return { trades: body.trades.map(parseTrade), url: bankPageUrl(body.url, this.origin) };
  }

  /** What a code offers. Changes nothing; the partner commits only with `answer`. */
  public async preview(member: TradeMember, code: string): Promise<{ preview: TradePreview; url: string }> {
    if (!TRADE_CODE.test(code)) throw new Error("Invalid trade code");
    const body = await this.post({ ...this.memberFields(member), action: "preview", code }, 15_000);
    return { preview: parseTradePreview(body.preview), url: bankPageUrl(body.url, this.origin) };
  }

  /**
   * Opens a trade and holds the offer in the proposer's vault. Never retried: the idempotency key (derived from the
   * Discord interaction) makes a repeat of the same command return the same trade instead of escrowing twice.
   */
  public async propose(member: TradeMember, offer: TradeOffer, idempotencyKey: string): Promise<TradeChange> {
    if (!KEY.test(idempotencyKey)) throw new Error("Invalid trade request key");
    const body = await this.post({ ...this.memberFields(member), action: "propose", ...this.offerFields(offer), idempotencyKey }, 30_000);
    return this.change(body);
  }

  /** The partner's answer to the revision they previewed; holds their side in escrow. */
  public async answer(member: TradeMember, code: string, rev: number, offer: TradeOffer): Promise<TradeChange> {
    if (!TRADE_CODE.test(code) || !Number.isInteger(rev) || rev < 0) throw new Error("Invalid trade answer");
    const body = await this.post({ ...this.memberFields(member), action: "answer", code, rev, ...this.offerFields(offer) }, 30_000);
    return this.change(body);
  }

  /** The proposer accepts the exact revision they saw; a newer revision is refused by the dashboard. */
  public async accept(member: TradeMember, id: string, rev: number): Promise<TradeChange> {
    if (!TRADE_ID.test(id) || !Number.isInteger(rev) || rev < 0) throw new Error("Invalid trade");
    const body = await this.post({ ...this.memberFields(member), action: "accept", id, rev }, 30_000);
    return this.change(body);
  }

  public async cancel(member: TradeMember, id: string): Promise<TradeChange> {
    if (!TRADE_ID.test(id)) throw new Error("Invalid trade");
    const body = await this.post({ ...this.memberFields(member), action: "cancel", id }, 30_000);
    return this.change(body);
  }

  private change(body: Record<string, unknown>): TradeChange {
    return { trade: parseTrade(body.trade), notify: notifyTarget(body.notify), url: bankPageUrl(body.url, this.origin) };
  }

  private offerFields(offer: TradeOffer) {
    if (!SOLARIS.test(offer.solaris) || offer.items.length > MAX_TRADE_LINES ||
        offer.items.some((line) => !LOT.test(line.lot) || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 1_000_000)) {
      throw new Error("Invalid trade offer");
    }
    return { solaris: offer.solaris, items: offer.items.map((line) => ({ lot: line.lot, quantity: line.quantity })) };
  }

  private memberFields(member: TradeMember) {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for dashboard trades");
    return {
      userId: member.userId,
      guildId: member.guildId,
      username: member.username.slice(0, 100),
      displayName: member.displayName.slice(0, 100),
    };
  }

  private post(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    return postBankRequest(this.fetcher, this.endpoint, this.token, payload, timeoutMs);
  }
}
