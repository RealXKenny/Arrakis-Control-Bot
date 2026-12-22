import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * The member's player bank on the dashboard (`POST /api/v1/bot/bank`, Bearer `DASHBOARD_API_TOKEN`) for `/bank`. The
 * dashboard owns the vault and every transfer rule (bank switched on, character linked and offline, never resending an
 * unconfirmed game change); the bot only names the member who ran the command and shows the answer. Every field is
 * validated before it reaches Discord, and amounts stay decimal strings.
 */
export interface BankMember {
  userId: string;
  guildId: string;
  username: string;
  roleIds: readonly string[];
}

export interface BankItem {
  templateId: string;
  name: string;
  quality: number;
  durability: { current: number; max: number } | null;
  augments: number;
}

export interface BankLot {
  lot: string;
  item: BankItem;
  available: number;
  reserved: number;
}

export type BankTransferState = "created" | "debit_sent" | "credit_sent" | "game_applied" | "needs_reconciliation" | "completed" | "failed";

export interface BankTransfer {
  id: string;
  kind: "deposit" | "withdrawal";
  asset: "solaris" | "item";
  amount: string;
  itemName: string | null;
  state: BankTransferState;
  failureCode: string | null;
  restoreNote: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface BankView {
  enabled: boolean;
  solaris: string;
  solarisReserved: string;
  lots: BankLot[];
  maxLots: number;
  transfers: BankTransfer[];
}

export interface BankHistory {
  transfers: BankTransfer[];
  page: number;
  pages: number;
  total: number;
}

export type BankWithdrawal =
  | { asset: "solaris"; amount: string; idempotencyKey: string }
  | { asset: "item"; lot: string; quantity: number; idempotencyKey: string };

export interface BankPaymentRequest {
  recipientId: string;
  amount: string;
  note?: string;
  confirmed: boolean;
  idempotencyKey: string;
}

export type BankPaymentResult =
  | { kind: "confirm"; amount: string; threshold: string; url: string }
  | { kind: "payment"; amount: string; state: "pending" | "returning" | "completed" | "failed"; failureCode: string | null; url: string };

export type DuelGame = "coin" | "dice";

export interface DuelRequest {
  opponentId: string;
  game: DuelGame;
  amount: string;
  idempotencyKey: string;
}

export interface DuelResult {
  state: "pending" | "returning" | "completed" | "failed";
  amount: string;
  winnerId: string | null;
  /** Dice only: each throw as [challenger, opponent]. */
  rolls: Array<[number, number]>;
  failureCode: string | null;
  failedUserId: string | null;
}

/** The dashboard said no, with its own member-facing reason (closed, online, not linked, not enough, too fast...). */
export class BankRefusedError extends Error {
  public constructor(public readonly code: string, public readonly reason: string) {
    super(`Bank refused (${code})`);
  }
}

/** The dashboard could not answer (an older dashboard without the route, an outage, or a malformed reply). */
export class BankUnavailableError extends Error {
  public constructor(public readonly reason: "unsupported" | "busy" | "failed") {
    super(`Bank unavailable (${reason})`);
  }
}

const MAX_RESPONSE_BYTES = 128_000;
const SNOWFLAKE = /^\d{15,25}$/;
const AMOUNT = /^\d{1,20}$/;
const LOT = /^[A-Za-z0-9_.:/&-]{1,200}$/;
const KEY = /^[A-Za-z0-9_.-]{8,64}$/;
const CODE = /^[A-Z_]{1,40}$/;
const STATES = new Set<BankTransferState>(["created", "debit_sent", "credit_sent", "game_applied", "needs_reconciliation", "completed", "failed"]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max = 1_000_000): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
/** Bounded text with control characters (line breaks included) folded to spaces, so one value stays on one line. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > max) return null;
  return [...value].map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? " " : char)).join("");
}

function invalid(): never {
  throw new Error("Invalid dashboard bank response");
}

/** One vault item record, or null when it is malformed (the caller drops that line). Shared with the trade client. */
export function parseBankItem(value: unknown): BankItem | null {
  if (!record(value)) return null;
  const templateId = text(value.templateId, 200);
  const name = text(value.name, 200);
  const quality = count(value.quality, 10);
  const augments = count(value.augments, 20);
  if (!templateId || !name || quality === null || augments === null) return null;
  let durability: BankItem["durability"] = null;
  if (record(value.durability)) {
    const current = typeof value.durability.current === "number" && Number.isFinite(value.durability.current) ? value.durability.current : null;
    const max = typeof value.durability.max === "number" && Number.isFinite(value.durability.max) ? value.durability.max : null;
    if (current !== null && max !== null && current >= 0 && max > 0) durability = { current, max };
  }
  return { templateId, name, quality, durability, augments };
}

export function parseBankTransfer(value: unknown): BankTransfer {
  if (!record(value)) return invalid();
  const id = text(value.id, 120);
  const state = value.state as BankTransferState;
  const createdAt = count(value.createdAt, Number.MAX_SAFE_INTEGER);
  const updatedAt = count(value.updatedAt, Number.MAX_SAFE_INTEGER);
  if (!id || (value.kind !== "deposit" && value.kind !== "withdrawal") || (value.asset !== "solaris" && value.asset !== "item") ||
      typeof value.amount !== "string" || !AMOUNT.test(value.amount) || !STATES.has(state) || createdAt === null || updatedAt === null) {
    return invalid();
  }
  return {
    id,
    kind: value.kind,
    asset: value.asset,
    amount: value.amount,
    itemName: text(value.itemName, 200),
    state,
    failureCode: typeof value.failureCode === "string" && CODE.test(value.failureCode) ? value.failureCode : null,
    restoreNote: text(value.restoreNote, 300),
    createdAt,
    updatedAt,
  };
}

export function parseBankView(value: unknown): BankView {
  if (!record(value) || typeof value.enabled !== "boolean" || typeof value.solaris !== "string" || !AMOUNT.test(value.solaris) ||
      typeof value.solarisReserved !== "string" || !AMOUNT.test(value.solarisReserved) || !Array.isArray(value.lots) ||
      value.lots.length > 500 || !Array.isArray(value.transfers) || value.transfers.length > 50) {
    return invalid();
  }
  const lots: BankLot[] = [];
  for (const entry of value.lots) {
    if (!record(entry) || typeof entry.lot !== "string" || !LOT.test(entry.lot)) continue;
    const item = parseBankItem(entry.item);
    const available = count(entry.available);
    const reserved = count(entry.reserved);
    if (item && available !== null && reserved !== null) lots.push({ lot: entry.lot, item, available, reserved });
  }
  return {
    enabled: value.enabled,
    solaris: value.solaris,
    solarisReserved: value.solarisReserved,
    lots,
    maxLots: count(value.maxLots, 10_000) ?? lots.length,
    transfers: value.transfers.map(parseBankTransfer),
  };
}

export function parseBankHistory(value: unknown): BankHistory {
  if (!record(value) || !Array.isArray(value.transfers) || value.transfers.length > 25) return invalid();
  const page = count(value.page, 1_000);
  const pages = count(value.pages, 1_000);
  const total = count(value.total, 100_000);
  if (page === null || pages === null || total === null || page < 1 || page > pages) return invalid();
  return { transfers: value.transfers.map(parseBankTransfer), page, pages, total };
}

export function parseBankPayment(body: Record<string, unknown>, url: string): BankPaymentResult {
  const { confirm, payment } = body;
  if (record(confirm) && typeof confirm.amount === "string" && AMOUNT.test(confirm.amount) &&
      typeof confirm.threshold === "string" && AMOUNT.test(confirm.threshold)) {
    return { kind: "confirm", amount: confirm.amount, threshold: confirm.threshold, url };
  }
  if (record(payment) && typeof payment.amount === "string" && AMOUNT.test(payment.amount) &&
      (payment.state === "pending" || payment.state === "returning" || payment.state === "completed" || payment.state === "failed")) {
    const failureCode = typeof payment.failureCode === "string" && CODE.test(payment.failureCode) ? payment.failureCode : null;
    return { kind: "payment", amount: payment.amount, state: payment.state, failureCode, url };
  }
  return invalid();
}

export function parseDuel(value: unknown): DuelResult {
  if (!record(value) || typeof value.amount !== "string" || !AMOUNT.test(value.amount) || !Array.isArray(value.rolls) || value.rolls.length > 100 ||
      (value.state !== "pending" && value.state !== "returning" && value.state !== "completed" && value.state !== "failed")) {
    return invalid();
  }
  const die = (face: unknown): face is number => typeof face === "number" && Number.isInteger(face) && face >= 1 && face <= 6;
  const rolls = value.rolls.map((roll): [number, number] => (Array.isArray(roll) && roll.length === 2 && die(roll[0]) && die(roll[1]) ? [roll[0], roll[1]] : invalid()));
  const id = (entry: unknown): string | null => (typeof entry === "string" && SNOWFLAKE.test(entry) ? entry : null);
  const winnerId = id(value.winnerId);
  if (value.state === "completed" && !winnerId) return invalid();
  const failureCode = typeof value.failureCode === "string" && CODE.test(value.failureCode) ? value.failureCode : null;
  return { state: value.state, amount: value.amount, winnerId, rolls, failureCode, failedUserId: id(value.failedUserId) };
}

/** A link back to the dashboard's bank page, only when it points at the configured dashboard. */
export function bankPageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.origin === origin) return url.toString();
    } catch {
      // Keep the default link.
    }
  }
  return `${origin}/bank`;
}

/**
 * One POST to a bank route of the bot API (`/api/v1/bot/bank`, `/api/v1/bot/bank-trades`). Both answer the same way:
 * `{ ok: true, apiVersion: "1", status: "ok", ... }` on success, `{ status: "refused", code, error }` with the bank's
 * own member-facing reason, a plain 404 from an older dashboard without the route, 429 when the member is too fast and
 * 503 when the bank store is down. Shared so `/bank` and `/trade` read refusals identically.
 *
 * @throws BankRefusedError for the bank's own refusals and rate limits.
 * @throws BankUnavailableError when the dashboard cannot answer (older, busy or failed).
 * @throws Error when a 200 answer is malformed.
 */
export async function postBankRequest(
  fetcher: typeof fetch,
  endpoint: URL,
  token: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  return dashboardRequest(fetcher, endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    redirect: "error",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  }, async (response) => {
    const raw = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard bank response too large");
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      body = null;
    }
    if (response.ok) {
      if (!record(body) || body.ok !== true || body.apiVersion !== "1" || body.status !== "ok") return invalid();
      return body;
    }
    // Only the bank's own refusals carry `status: "refused"`; an older dashboard answers a plain 404 page.
    if (record(body) && body.status === "refused" && typeof body.code === "string" && CODE.test(body.code)) {
      throw new BankRefusedError(body.code, text(body.error, 300) ?? "The bank refused that.");
    }
    // A dashboard without a newer action (`pay`, `history`) answers 400 "invalid" instead of 404.
    if (response.status === 404 || (response.status === 400 && record(body) && body.status === "invalid")) {
      throw new BankUnavailableError("unsupported");
    }
    if (response.status === 429) throw new BankRefusedError("RATE_LIMITED", "You are going too fast. Try again in a moment.");
    if (response.status === 503) throw new BankUnavailableError("busy");
    throw new BankUnavailableError("failed");
  });
}

export class DashboardBankClient {
  private readonly endpoint: URL;
  private readonly duelEndpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/bank", base);
    this.duelEndpoint = new URL("/api/v1/bot/duel", base);
    this.origin = base.origin;
  }

  public async view(member: BankMember): Promise<{ bank: BankView; url: string }> {
    const body = await this.post({ ...this.memberFields(member), action: "view" }, 15_000);
    return { bank: parseBankView(body.bank), url: bankPageUrl(body.url, this.origin) };
  }

  /** One page of the member's deposits and withdrawals, newest first. */
  public async history(member: BankMember, page: number): Promise<{ history: BankHistory; url: string }> {
    const body = await this.post({ ...this.memberFields(member), action: "history", page }, 15_000);
    return { history: parseBankHistory(body.history), url: bankPageUrl(body.url, this.origin) };
  }

  /**
   * Starts a withdrawal. Never retried: the idempotency key (derived from the Discord interaction) makes a repeat of the
   * same command resume the same transfer on the dashboard instead of sending a second one.
   */
  public async withdraw(member: BankMember, withdrawal: BankWithdrawal): Promise<{ transfer: BankTransfer; url: string }> {
    if (!KEY.test(withdrawal.idempotencyKey)) throw new Error("Invalid bank request key");
    const fields = withdrawal.asset === "solaris"
      ? { asset: "solaris", amount: withdrawal.amount, idempotencyKey: withdrawal.idempotencyKey }
      : { asset: "item", lot: withdrawal.lot, quantity: withdrawal.quantity, idempotencyKey: withdrawal.idempotencyKey };
    // A withdrawal waits for the game server to confirm, so it gets longer than a balance read.
    const body = await this.post({ ...this.memberFields(member), action: "withdraw", ...fields }, 45_000);
    return { transfer: parseBankTransfer(body.transfer), url: bankPageUrl(body.url, this.origin) };
  }

  /** Pays another member's bank. A dashboard without the action answers 400, reported as unsupported. */
  public async pay(member: BankMember, payment: BankPaymentRequest): Promise<BankPaymentResult> {
    if (!KEY.test(payment.idempotencyKey) || !SNOWFLAKE.test(payment.recipientId)) throw new Error("Invalid bank payment");
    const body = await this.post({ ...this.memberFields(member), action: "pay", ...payment }, 30_000);
    return parseBankPayment(body, bankPageUrl(body.url, this.origin));
  }

  /** Plays an accepted duel between `challenger` and another member. Safe to repeat: the key names the challenge. */
  public async duel(challenger: BankMember, duel: DuelRequest): Promise<DuelResult> {
    if (!KEY.test(duel.idempotencyKey) || !SNOWFLAKE.test(duel.opponentId)) throw new Error("Invalid duel");
    const body = await postBankRequest(this.fetcher, this.duelEndpoint, this.token, { ...this.memberFields(challenger), ...duel }, 30_000);
    return parseDuel(body.duel);
  }

  private memberFields(member: BankMember) {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard bank");
    return {
      userId: member.userId,
      guildId: member.guildId,
      username: member.username.slice(0, 100),
      roles: member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50),
    };
  }

  private post(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    return postBankRequest(this.fetcher, this.endpoint, this.token, payload, timeoutMs);
  }
}
