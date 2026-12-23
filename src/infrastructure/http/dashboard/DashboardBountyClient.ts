import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";
import type { BankMember } from "./DashboardBankClient.js";

/**
 * The dashboard's bounty board (`POST /api/v1/bot/bounties`, Bearer `DASHBOARD_API_TOKEN`) for `/bounty`. The dashboard
 * owns the board and every rule (bank switched on, Solaris held in the poster's bank, kills from the game's recorded
 * PvP history, no own bounty, no guildmate of the target, one kill per hunter and target a day); the bot only names
 * the member who ran the command and shows the answer. Every field is validated before it reaches Discord, and
 * amounts stay decimal strings.
 */
export type BountyState = "open" | "won" | "claimed" | "expired" | "cancelled";

export interface Bounty {
  id: string;
  targetName: string;
  amount: string;
  state: BountyState;
  createdAt: number;
  expiresAt: number;
  kill: { at: number; killerName: string | null } | null;
  claimedAt: number | null;
  mine: boolean;
  posterName: string | null;
  collectable: boolean;
}

/** One of the member's own bounties, with how it ended once it has. */
export interface OwnBounty extends Bounty {
  endedAt: number | null;
  endReason: "expired" | "poster" | "staff" | "system" | null;
}

export interface BountyLimits {
  min: number;
  maxActive: number;
  days: number;
  claimHours: number;
  cooldownHours: number;
}

export interface BountyBoard {
  bankOpen: boolean;
  linked: boolean;
  board: Bounty[];
  mine: Bounty[];
  limits: BountyLimits;
}

/** One line of the public board message: a running bounty and who put it up. */
export interface ListedBounty {
  targetName: string;
  posterName: string;
  amount: string;
  state: BountyState;
  expiresAt: number;
}

export interface BountyRefusal {
  targetName: string;
  code: string;
  error: string;
}

/** The dashboard said no, with its own member-facing reason (closed, not linked, too small, same guild...). */
export class BountyRefusedError extends Error {
  public constructor(public readonly code: string, public readonly reason: string) {
    super(`Bounty refused (${code})`);
  }
}

/** The dashboard could not answer (an older dashboard without the route, an outage, or a malformed reply). */
export class BountyUnavailableError extends Error {
  public constructor(public readonly reason: "unsupported" | "busy" | "failed") {
    super(`Bounty board unavailable (${reason})`);
  }
}

const MAX_RESPONSE_BYTES = 128_000;
const SNOWFLAKE = /^\d{15,25}$/;
const AMOUNT = /^\d{1,20}$/;
const ID = /^bt_[a-f0-9]{32}$/;
const KEY = /^[A-Za-z0-9_.-]{8,64}$/;
const CODE = /^[A-Z_]{1,40}$/;
const STATES = new Set<BountyState>(["open", "won", "claimed", "expired", "cancelled"]);

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
/** Bounded text with control characters (line breaks included) folded to spaces, so one value stays on one line. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > max) return null;
  return [...value].map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? " " : char)).join("");
}

function invalid(): never {
  throw new Error("Invalid dashboard bounty response");
}

export function parseBounty(value: unknown): Bounty {
  if (!record(value)) return invalid();
  const targetName = text(value.targetName, 64);
  const createdAt = count(value.createdAt);
  const expiresAt = count(value.expiresAt);
  if (typeof value.id !== "string" || !ID.test(value.id) || !targetName || typeof value.amount !== "string" || !AMOUNT.test(value.amount) ||
      !STATES.has(value.state as BountyState) || createdAt === null || expiresAt === null) {
    return invalid();
  }
  let kill: Bounty["kill"] = null;
  if (record(value.kill)) {
    const at = count(value.kill.at);
    if (at === null) return invalid();
    kill = { at, killerName: text(value.kill.killerName, 64) };
  }
  return {
    id: value.id,
    targetName,
    amount: value.amount,
    state: value.state as BountyState,
    createdAt,
    expiresAt,
    kill,
    claimedAt: count(value.claimedAt),
    mine: value.mine === true,
    posterName: text(value.posterName, 64),
    collectable: value.collectable === true,
  };
}

const END_REASONS = new Set(["expired", "poster", "staff", "system"]);

export function parseOwnBounty(value: unknown): OwnBounty {
  const bounty = parseBounty(value);
  const extra = value as Record<string, unknown>;
  return {
    ...bounty,
    endedAt: count(extra.endedAt),
    endReason: typeof extra.endReason === "string" && END_REASONS.has(extra.endReason) ? (extra.endReason as OwnBounty["endReason"]) : null,
  };
}

function parseList(value: unknown, max: number): Bounty[] {
  if (!Array.isArray(value) || value.length > max) return invalid();
  return value.map(parseBounty);
}

function parseLimits(value: unknown): BountyLimits {
  if (!record(value)) return invalid();
  const limits = {
    min: count(value.min),
    maxActive: count(value.maxActive, 1_000),
    days: count(value.days, 365),
    claimHours: count(value.claimHours, 10_000),
    cooldownHours: count(value.cooldownHours, 10_000),
  };
  if (Object.values(limits).some((entry) => entry === null)) return invalid();
  return limits as BountyLimits;
}

/** A link back to the dashboard's bounty board, only when it points at the configured dashboard. */
function pageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      if (url.origin === origin) return url.toString();
    } catch {
      // Keep the default link.
    }
  }
  return `${origin}/pvp?tab=bounties`;
}

export class DashboardBountyClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/bounties", base);
    this.origin = base.origin;
  }

  public async view(member: BankMember): Promise<{ board: BountyBoard; url: string }> {
    const body = await this.send({ ...this.memberFields(member), action: "view" }, 15_000);
    if (typeof body.bankOpen !== "boolean" || typeof body.linked !== "boolean") return invalid();
    return {
      board: { bankOpen: body.bankOpen, linked: body.linked, board: parseList(body.board, 50), mine: parseList(body.mine, 50), limits: parseLimits(body.limits) },
      url: pageUrl(body.url, this.origin),
    };
  }

  /** Every running bounty with its poster, largest first, for the public board message. */
  public async list(guildId: string): Promise<{ bounties: ListedBounty[]; total: number; url: string }> {
    if (!SNOWFLAKE.test(guildId)) throw new Error("Invalid server for the dashboard bounty board");
    const body = await this.send({ guildId, action: "board" }, 15_000);
    const total = count(body.total, 100_000);
    if (!Array.isArray(body.board) || body.board.length > 25 || total === null) return invalid();
    const bounties = body.board.map((entry): ListedBounty => {
      if (!record(entry)) return invalid();
      const targetName = text(entry.targetName, 64);
      const posterName = text(entry.posterName, 64);
      const expiresAt = count(entry.expiresAt);
      if (!targetName || !posterName || expiresAt === null || typeof entry.amount !== "string" || !AMOUNT.test(entry.amount) || !STATES.has(entry.state as BountyState)) return invalid();
      return { targetName, posterName, amount: entry.amount, state: entry.state as BountyState, expiresAt };
    });
    return { bounties, total, url: pageUrl(body.url, this.origin) };
  }

  /** The member's own bounties, running and finished, newest first. */
  public async mine(member: BankMember): Promise<{ bounties: OwnBounty[]; total: number; url: string }> {
    const body = await this.send({ ...this.memberFields(member), action: "mine" }, 15_000);
    const total = count(body.total, 10_000);
    if (!Array.isArray(body.bounties) || body.bounties.length > 25 || total === null) return invalid();
    return { bounties: body.bounties.map(parseOwnBounty), total, url: pageUrl(body.url, this.origin) };
  }

  public async targets(member: BankMember, query: string): Promise<string[]> {
    const body = await this.send({ ...this.memberFields(member), action: "targets", query: query.slice(0, 64) }, 2_500);
    if (!Array.isArray(body.targets) || body.targets.length > 25) return invalid();
    return body.targets.map((name) => text(name, 64)).filter((name): name is string => name !== null);
  }

  /** Posts a bounty. Never retried: the key (derived from the Discord interaction) makes a repeat resume the same bounty. */
  public async post(member: BankMember, input: { targetName: string; amount: string; idempotencyKey: string }): Promise<{ bounty: Bounty; url: string }> {
    if (!KEY.test(input.idempotencyKey)) throw new Error("Invalid bounty request key");
    const body = await this.send({
      ...this.memberFields(member),
      action: "post",
      targetName: input.targetName.slice(0, 64),
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    }, 15_000);
    return { bounty: parseBounty(body.bounty), url: pageUrl(body.url, this.origin) };
  }

  public async cancel(member: BankMember, id: string): Promise<{ bounty: Bounty; url: string }> {
    if (!ID.test(id)) throw new BountyRefusedError("BOUNTY_NOT_FOUND", "That bounty no longer exists.");
    const body = await this.send({ ...this.memberFields(member), action: "cancel", id }, 15_000);
    return { bounty: parseBounty(body.bounty), url: pageUrl(body.url, this.origin) };
  }

  /** Collects every bounty the member's character won. Never retried; collecting again is safe on the dashboard. */
  public async collect(member: BankMember): Promise<{ claimed: Bounty[]; refused: BountyRefusal[]; url: string }> {
    const body = await this.send({ ...this.memberFields(member), action: "collect" }, 30_000);
    if (!Array.isArray(body.refused) || body.refused.length > 25) return invalid();
    const refused: BountyRefusal[] = [];
    for (const entry of body.refused) {
      const targetName = record(entry) ? text(entry.targetName, 64) : null;
      const error = record(entry) ? text(entry.error, 300) : null;
      if (!record(entry) || !targetName || !error || typeof entry.code !== "string" || !CODE.test(entry.code)) return invalid();
      refused.push({ targetName, code: entry.code, error });
    }
    return { claimed: parseList(body.claimed, 25), refused, url: pageUrl(body.url, this.origin) };
  }

  private memberFields(member: BankMember) {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard bounty board");
    return {
      userId: member.userId,
      guildId: member.guildId,
      username: member.username.slice(0, 100),
      roles: member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50),
    };
  }

  private async send(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    }, async (response) => {
      const raw = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard bounty response too large");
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
      // Only the board's own refusals carry `status: "refused"`; an older dashboard answers a plain 404 page.
      if (record(body) && body.status === "refused" && typeof body.code === "string" && CODE.test(body.code)) {
        throw new BountyRefusedError(body.code, text(body.error, 300) ?? "The bounty board refused that.");
      }
      // A dashboard without a newer action (`mine`) answers 400 "invalid" instead of 404.
      if (response.status === 404 || (response.status === 400 && record(body) && body.status === "invalid")) {
        throw new BountyUnavailableError("unsupported");
      }
      if (response.status === 429) throw new BountyRefusedError("RATE_LIMITED", "You are going too fast. Try again in a moment.");
      if (response.status === 503) throw new BountyUnavailableError("busy");
      throw new BountyUnavailableError("failed");
    });
  }
}
