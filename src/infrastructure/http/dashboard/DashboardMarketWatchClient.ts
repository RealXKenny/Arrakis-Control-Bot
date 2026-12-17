import { postBankRequest } from "./DashboardBankClient.js";

/**
 * Market price alerts from the dashboard (`POST /api/v1/bot/market-watch`, Bearer `DASHBOARD_API_TOKEN`) for
 * `/market-watch` (#74). The watchlist lives on the member's dashboard Market planner, so a watch added here shows on
 * the planner and the other way round; the dashboard's alert worker checks prices and queues the DMs, which reach the
 * member through the existing reminders feed. The bot only names the member who ran the command.
 *
 * Refusals and outages reuse the bank route errors (`BankRefusedError`, `BankUnavailableError`) through
 * `postBankRequest`. Every field is validated; a malformed answer throws instead of showing half a watchlist.
 */
export interface MarketWatchMember {
  userId: string;
  guildId: string;
  username: string;
  roleIds: readonly string[];
}

export interface MarketWatch {
  id: string;
  templateId: string;
  name: string;
  grade: number | null;
  below: string | null;
  above: string | null;
  cooldownMinutes: number;
}

export interface MarketSuggestion {
  templateId: string;
  name: string;
  grade: number | null;
  lowestPrice: string | null;
}

export interface MarketWatchList {
  watches: MarketWatch[];
  limit: number;
  dmAlerts: boolean;
  url: string;
}

export interface MarketWatchAdded {
  watch: MarketWatch;
  updated: boolean;
  lowestPrice: string | null;
  count: number;
  limit: number;
  dmAlerts: boolean;
  url: string;
}

export interface MarketWatchRemoved {
  removed: MarketWatch;
  count: number;
  limit: number;
  url: string;
}

export interface NewMarketWatch {
  /** A template ID from the autocomplete, or an exact item name. */
  item: string;
  grade: number | null;
  below: string | null;
  above: string | null;
  cooldownMinutes: number;
}

/** The cooldowns the dashboard planner offers, in minutes. */
export const WATCH_COOLDOWNS = [15, 60, 240, 1440] as const;

const SNOWFLAKE = /^\d{15,25}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRICE = /^(0|[1-9][0-9]{0,29})$/;
const TEMPLATE_ID = /^[\w./:-]{1,128}$/;
/** Autocomplete has three seconds to answer Discord, so a search gives up well before that. */
const SEARCH_TIMEOUT_MS = 2_500;
const CHANGE_TIMEOUT_MS = 15_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max: number): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null);
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null);
const price = (value: unknown): string | null | undefined => (value === null ? null : typeof value === "string" && PRICE.test(value) ? value : undefined);
const grade = (value: unknown): number | null | undefined => (value === null ? null : count(value, 99) ?? undefined);

function invalid(): never {
  throw new Error("Invalid dashboard market watch answer");
}

export function parseWatch(value: unknown): MarketWatch {
  if (!record(value)) return invalid();
  const id = typeof value.id === "string" && UUID.test(value.id) ? value.id : null;
  const templateId = typeof value.templateId === "string" && TEMPLATE_ID.test(value.templateId) ? value.templateId : null;
  const name = text(value.name, 120);
  const watchGrade = grade(value.grade);
  const below = price(value.below);
  const above = price(value.above);
  const cooldownMinutes = count(value.cooldownMinutes, 1440);
  if (!id || !templateId || !name || watchGrade === undefined || below === undefined || above === undefined || cooldownMinutes === null) return invalid();
  return { id, templateId, name, grade: watchGrade, below, above, cooldownMinutes };
}

function parseSuggestion(value: unknown): MarketSuggestion | null {
  if (!record(value)) return null;
  const templateId = typeof value.templateId === "string" && TEMPLATE_ID.test(value.templateId) ? value.templateId : null;
  const name = text(value.name, 120);
  const itemGrade = grade(value.grade);
  const lowestPrice = price(value.lowestPrice);
  if (!templateId || !name || itemGrade === undefined || lowestPrice === undefined) return null;
  return { templateId, name, grade: itemGrade, lowestPrice };
}

/** A link to the dashboard's market planner, only when it points at the configured dashboard. */
export function plannerPageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value, origin);
      if (url.origin === origin && !url.username && !url.password) return url.toString();
    } catch {
      // Fall through to the dashboard's own page.
    }
  }
  return `${origin}/market/planner`;
}

function limitOf(body: Record<string, unknown>): number {
  return count(body.limit, 100) ?? invalid();
}

export class DashboardMarketWatchClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/market-watch", base);
    this.origin = base.origin;
  }

  /** Item suggestions for the autocomplete; an empty query asks nothing. */
  public async search(member: MarketWatchMember, query: string): Promise<MarketSuggestion[]> {
    const q = query.trim().slice(0, 100);
    if (!q) return [];
    const body = await this.post(member, { action: "search", q }, SEARCH_TIMEOUT_MS);
    if (!Array.isArray(body.items)) return invalid();
    return body.items.slice(0, 25).map(parseSuggestion).filter((item): item is MarketSuggestion => item !== null);
  }

  public async list(member: MarketWatchMember): Promise<MarketWatchList> {
    const body = await this.post(member, { action: "list" }, CHANGE_TIMEOUT_MS);
    if (!Array.isArray(body.watches)) return invalid();
    return { watches: body.watches.map(parseWatch), limit: limitOf(body), dmAlerts: body.dmAlerts !== false, url: plannerPageUrl(body.url, this.origin) };
  }

  public async add(member: MarketWatchMember, watch: NewMarketWatch): Promise<MarketWatchAdded> {
    const body = await this.post(member, {
      action: "add",
      item: watch.item.trim().slice(0, 128),
      grade: watch.grade,
      below: watch.below,
      above: watch.above,
      cooldownMinutes: watch.cooldownMinutes,
    }, CHANGE_TIMEOUT_MS);
    const lowestPrice = price(body.lowestPrice);
    const watches = count(body.count, 100);
    if (lowestPrice === undefined || watches === null) return invalid();
    return {
      watch: parseWatch(body.watch),
      updated: body.updated === true,
      lowestPrice,
      count: watches,
      limit: limitOf(body),
      dmAlerts: body.dmAlerts !== false,
      url: plannerPageUrl(body.url, this.origin),
    };
  }

  public async remove(member: MarketWatchMember, watchId: string): Promise<MarketWatchRemoved> {
    if (!UUID.test(watchId)) throw new Error("Invalid market watch ID");
    const body = await this.post(member, { action: "remove", watchId }, CHANGE_TIMEOUT_MS);
    const watches = count(body.count, 100);
    if (watches === null) return invalid();
    return { removed: parseWatch(body.removed), count: watches, limit: limitOf(body), url: plannerPageUrl(body.url, this.origin) };
  }

  private post(member: MarketWatchMember, payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard market watch");
    return postBankRequest(this.fetcher, this.endpoint, this.token, {
      userId: member.userId,
      guildId: member.guildId,
      username: member.username.slice(0, 100),
      roles: member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50),
      ...payload,
    }, timeoutMs);
  }
}
