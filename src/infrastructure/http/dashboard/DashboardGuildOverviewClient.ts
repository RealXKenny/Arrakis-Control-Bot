import { postBankRequest } from "./DashboardBankClient.js";

/**
 * A member's guild at a glance from the dashboard (`POST /api/v1/bot/guild-overview`, Bearer `DASHBOARD_API_TOKEN`)
 * for `/guild` (#69). The dashboard works out the member's guild from their linked character and verifies membership
 * against the live roster before it returns anything guild-private; the bot only names the member who asked.
 *
 * Refusals and outages reuse the bank route errors (`BankRefusedError`, `BankUnavailableError`) through
 * `postBankRequest`. Every field is validated; a section the dashboard could not read arrives as `null` and stays so.
 */
export interface GuildOverviewMember {
  userId: string;
  guildId: string;
  username: string;
  roleIds: readonly string[];
}

export interface GuildOverview {
  guild: { id: string; name: string; faction: string | null; members: number } | null;
  online: { count: number; names: string[] } | null;
  bank: { solaris: string; items: number } | null;
  bankOpen: boolean;
  operations: Array<{ title: string; kind: string; startsAt: number; signedUp: number; seats: number }>;
  war: { rank: number | null; guilds: number; kills: number; deaths: number; weekEndsAt: number } | null;
  url: string;
}

const SNOWFLAKE = /^\d{15,25}$/;
const AMOUNT = /^\d{1,20}$/;
const MAX_NAMES = 10;
const MAX_OPERATIONS = 3;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max = 1_000_000): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null);
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null);

function invalid(): never {
  throw new Error("Invalid dashboard guild overview");
}

function parseGuild(value: unknown): GuildOverview["guild"] {
  if (value === null) return null;
  if (!record(value)) return invalid();
  const id = text(value.id, 128);
  const name = text(value.name, 100);
  const members = count(value.members, 10_000);
  if (!id || !name || members === null || (value.faction !== null && typeof value.faction !== "string")) return invalid();
  return { id, name, faction: text(value.faction, 50), members };
}

function parseOnline(value: unknown): GuildOverview["online"] {
  if (value === null) return null;
  if (!record(value) || !Array.isArray(value.names)) return invalid();
  const online = count(value.count, 10_000);
  if (online === null) return invalid();
  return { count: online, names: value.names.slice(0, MAX_NAMES).map((name) => text(name, 64)).filter((name): name is string => name !== null) };
}

function parseOperation(value: unknown): GuildOverview["operations"][number] | null {
  if (!record(value)) return null;
  const title = text(value.title, 100);
  const kind = text(value.kind, 40);
  const startsAt = count(value.startsAt, Number.MAX_SAFE_INTEGER);
  const signedUp = count(value.signedUp, 1_000);
  const seats = count(value.seats, 1_000);
  return title && kind && startsAt !== null && signedUp !== null && seats !== null ? { title, kind, startsAt, signedUp, seats } : null;
}

function parseWar(value: unknown): GuildOverview["war"] {
  if (value === null) return null;
  if (!record(value)) return invalid();
  const guilds = count(value.guilds, 10_000);
  const kills = count(value.kills);
  const deaths = count(value.deaths);
  const weekEndsAt = count(value.weekEndsAt, Number.MAX_SAFE_INTEGER);
  const rank = value.rank === null ? null : count(value.rank, 10_000);
  if (guilds === null || kills === null || deaths === null || weekEndsAt === null || (value.rank !== null && rank === null)) return invalid();
  return { rank, guilds, kills, deaths, weekEndsAt };
}

/** A link to the dashboard's Guild page, only when it points at the configured dashboard. */
function guildPageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value, origin);
      if (url.origin === origin && !url.username && !url.password) return url.toString();
    } catch {
      // Fall through to the dashboard's own page.
    }
  }
  return `${origin}/guild`;
}

export function parseGuildOverview(body: Record<string, unknown>, origin: string): GuildOverview {
  const bank = body.bank;
  if (bank !== null && (!record(bank) || typeof bank.solaris !== "string" || !AMOUNT.test(bank.solaris) || count(bank.items, 10_000) === null)) return invalid();
  if (!Array.isArray(body.operations)) return invalid();
  return {
    guild: parseGuild(body.guild),
    online: parseOnline(body.online),
    bank: record(bank) ? { solaris: bank.solaris as string, items: bank.items as number } : null,
    bankOpen: body.bankOpen === true,
    operations: body.operations.slice(0, MAX_OPERATIONS).map(parseOperation).filter((entry): entry is GuildOverview["operations"][number] => entry !== null),
    war: parseWar(body.war),
    url: guildPageUrl(body.url, origin),
  };
}

export class DashboardGuildOverviewClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/guild-overview", base);
    this.origin = base.origin;
  }

  public async view(member: GuildOverviewMember): Promise<GuildOverview> {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard guild overview");
    const body = await postBankRequest(this.fetcher, this.endpoint, this.token, {
      userId: member.userId,
      guildId: member.guildId,
      username: member.username.slice(0, 100),
      roles: member.roleIds.filter((id) => SNOWFLAKE.test(id)).slice(0, 50),
    }, 20_000);
    return parseGuildOverview(body, this.origin);
  }
}
