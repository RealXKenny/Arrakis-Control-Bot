import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/**
 * Reads the dashboard's weekly leaderboards (`GET /api/v1/bot/weekly-leaderboards`, Bearer `DASHBOARD_API_TOKEN`):
 * this week's top characters and last week's winners for the Solaris, dungeon runs, PvP kills and playtime races, and
 * the guild wars scoreboard. The dashboard runs the races and pays the prizes; the bot only shows them. Names only,
 * never ids.
 */
export type WeeklyPayment = "paid" | "waiting" | "checking";

export interface WeeklyStanding {
  rank: number;
  name: string | null;
  /** Solaris race: Solaris gained, decimal string. */
  gain?: string;
  /** Dungeon race: runs cleared. */
  runs?: number;
  /** PvP race: player kills this week. */
  kills?: number;
  /** Playtime race: seconds played this week. */
  seconds?: number;
}

export interface WeeklyWinner extends WeeklyStanding {
  prize: string;
  payment: WeeklyPayment | null;
}

export interface WeeklyBoard {
  weekId: string;
  endsAt: number;
  standings: WeeklyStanding[];
  /** Prize per place for the running week; empty when prizes are off. */
  prizes: string[];
  last: { weekId: string; winners: WeeklyWinner[] } | null;
}

/** One guild's week: PvP kills and deaths its members got, members with a kill, and its top fighter. */
export interface GuildWarStanding {
  rank: number;
  guild: string;
  kills: number;
  deaths: number;
  fighters: number;
  mvp: string | null;
}

/** Kills between two guilds this week: `kills[0]` is what `guilds[0]` scored against `guilds[1]`. */
export interface GuildRivalry {
  guilds: [string, string];
  kills: [number, number];
}

export interface GuildWarWinner {
  rank: number;
  guild: string;
  kills: number;
  deaths: number;
}

/** The guild wars scoreboard: this week's guild standings and rivalries, and last week's top guilds. */
export interface GuildWarsBoard {
  weekId: string;
  endsAt: number;
  standings: GuildWarStanding[];
  rivalries: GuildRivalry[];
  last: { weekId: string; winners: GuildWarWinner[] } | null;
}

/** Last week's bank and bounty totals (dashboard 2.0.43, #154): exact Solari as decimal strings, no names. */
export interface WeeklyEconomy {
  weekId: string;
  bank: { deposits: number; withdrawals: number; depositedSolari: string; withdrawnSolari: string; biggestDeposit: string; biggestWithdrawal: string };
  bounties: { claimed: number; paidSolari: string; biggest: string };
}

export interface WeeklySnapshot {
  solaris: WeeklyBoard | null;
  dungeons: WeeklyBoard | null;
  /** Absent before dashboard 2.0.36. */
  pvp: WeeklyBoard | null;
  playtime: WeeklyBoard | null;
  /** Absent before dashboard 2.0.36, and null when the server does not record PvP combat. */
  guildWars: GuildWarsBoard | null;
  /** Absent before dashboard 2.0.43, and null while the dashboard's bank is switched off. */
  economy: WeeklyEconomy | null;
  fetchedAt: number;
}

const MAX_RESPONSE_BYTES = 200_000;
const MAX_CACHE_AGE_MS = 60_000;
const MAX_STALE_AGE_MS = 3_600_000;
const RETRY_DELAY_MS = 30_000;
const WEEK_ID = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,30}$/;
const PAYMENTS = new Set<WeeklyPayment>(["paid", "waiting", "checking"]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function name(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 64) : null;
}

function standing(value: unknown, fallbackRank: number): WeeklyStanding | null {
  if (!record(value)) return null;
  const rank = Number.isSafeInteger(value.rank) && (value.rank as number) > 0 ? (value.rank as number) : fallbackRank;
  const entry: WeeklyStanding = { rank, name: name(value.name) };
  if (typeof value.gain === "string" && AMOUNT.test(value.gain)) entry.gain = value.gain;
  for (const key of ["runs", "kills", "seconds"] as const) {
    if (Number.isSafeInteger(value[key]) && (value[key] as number) >= 0) entry[key] = value[key] as number;
  }
  return entry.gain !== undefined || entry.runs !== undefined || entry.kills !== undefined || entry.seconds !== undefined ? entry : null;
}

/** One board, validated. A malformed board is dropped (null) rather than half shown. */
export function parseWeeklyBoard(value: unknown): WeeklyBoard | null {
  if (!record(value) || !record(value.week) || typeof value.week.id !== "string" || !WEEK_ID.test(value.week.id)) return null;
  if (!Array.isArray(value.week.standings) || !Array.isArray(value.prizes)) return null;
  const standings = value.week.standings.slice(0, 10).map((entry, index) => standing(entry, index + 1));
  if (standings.some((entry) => entry === null)) return null;
  const prizes = value.prizes.slice(0, 10).filter((prize): prize is string => typeof prize === "string" && AMOUNT.test(prize));
  let last: WeeklyBoard["last"] = null;
  if (record(value.last) && typeof value.last.id === "string" && WEEK_ID.test(value.last.id) && Array.isArray(value.last.winners)) {
    const winners: WeeklyWinner[] = [];
    for (const [index, entry] of value.last.winners.slice(0, 10).entries()) {
      if (!record(entry)) continue;
      const base = standing({ ...entry, rank: entry.place }, index + 1);
      if (!base || typeof entry.prize !== "string" || !AMOUNT.test(entry.prize)) continue;
      const payment = typeof entry.payment === "string" && PAYMENTS.has(entry.payment as WeeklyPayment) ? (entry.payment as WeeklyPayment) : null;
      winners.push({ ...base, prize: entry.prize, payment });
    }
    last = { weekId: value.last.id, winners };
  }
  const endsAt = Number(value.week.endsAt);
  return { weekId: value.week.id, endsAt: Number.isFinite(endsAt) ? endsAt : 0, standings: standings as WeeklyStanding[], prizes, last };
}

const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** The guild wars board, validated. A malformed board is dropped (null); a malformed row or rivalry is skipped. */
export function parseGuildWars(value: unknown): GuildWarsBoard | null {
  if (!record(value) || !record(value.week) || typeof value.week.id !== "string" || !WEEK_ID.test(value.week.id)) return null;
  if (!Array.isArray(value.week.standings) || !Array.isArray(value.week.rivalries)) return null;
  const standings: GuildWarStanding[] = [];
  for (const [index, entry] of value.week.standings.slice(0, 10).entries()) {
    if (!record(entry)) continue;
    const guild = name(entry.guild);
    if (!guild || !count(entry.kills) || !count(entry.deaths)) continue;
    const rank = Number.isSafeInteger(entry.rank) && (entry.rank as number) > 0 ? (entry.rank as number) : index + 1;
    standings.push({ rank, guild, kills: entry.kills, deaths: entry.deaths, fighters: count(entry.fighters) ? entry.fighters : 0, mvp: name(entry.mvp) });
  }
  const rivalries: GuildRivalry[] = [];
  for (const entry of value.week.rivalries.slice(0, 5)) {
    if (!record(entry) || !Array.isArray(entry.guilds) || !Array.isArray(entry.kills)) continue;
    const [first, second] = [name(entry.guilds[0]), name(entry.guilds[1])];
    const [a, b] = entry.kills as unknown[];
    if (first && second && count(a) && count(b)) rivalries.push({ guilds: [first, second], kills: [a, b] });
  }
  let last: GuildWarsBoard["last"] = null;
  if (record(value.last) && typeof value.last.id === "string" && WEEK_ID.test(value.last.id) && Array.isArray(value.last.winners)) {
    const winners: GuildWarWinner[] = [];
    for (const [index, entry] of value.last.winners.slice(0, 3).entries()) {
      if (!record(entry)) continue;
      const guild = name(entry.guild);
      if (!guild || !count(entry.kills) || !count(entry.deaths)) continue;
      const rank = Number.isSafeInteger(entry.place) && (entry.place as number) > 0 ? (entry.place as number) : index + 1;
      winners.push({ rank, guild, kills: entry.kills, deaths: entry.deaths });
    }
    last = { weekId: value.last.id, winners };
  }
  const endsAt = Number(value.week.endsAt);
  return { weekId: value.week.id, endsAt: Number.isFinite(endsAt) ? endsAt : 0, standings, rivalries, last };
}

/** Last week's bank and bounty totals, validated; anything malformed drops the whole section (null). */
export function parseWeeklyEconomy(value: unknown): WeeklyEconomy | null {
  if (!record(value) || !record(value.last)) return null;
  const last = value.last;
  if (typeof last.id !== "string" || !WEEK_ID.test(last.id) || !record(last.bank) || !record(last.bounties)) return null;
  const { bank, bounties } = last;
  const amounts = [bank.depositedSolari, bank.withdrawnSolari, bank.biggestDeposit, bank.biggestWithdrawal, bounties.paidSolari, bounties.biggest];
  if (!amounts.every((amount) => typeof amount === "string" && AMOUNT.test(amount))) return null;
  if (!count(bank.deposits) || !count(bank.withdrawals) || !count(bounties.claimed)) return null;
  return {
    weekId: last.id,
    bank: {
      deposits: bank.deposits,
      withdrawals: bank.withdrawals,
      depositedSolari: bank.depositedSolari as string,
      withdrawnSolari: bank.withdrawnSolari as string,
      biggestDeposit: bank.biggestDeposit as string,
      biggestWithdrawal: bank.biggestWithdrawal as string,
    },
    bounties: { claimed: bounties.claimed, paidSolari: bounties.paidSolari as string, biggest: bounties.biggest as string },
  };
}

export function parseWeeklyFeed(value: unknown, now = Date.now()): WeeklySnapshot {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1") throw new Error("Invalid dashboard weekly leaderboards response");
  return {
    solaris: parseWeeklyBoard(value.solaris),
    dungeons: parseWeeklyBoard(value.dungeons),
    pvp: parseWeeklyBoard(value.pvp),
    playtime: parseWeeklyBoard(value.playtime),
    guildWars: parseGuildWars(value.guildWars),
    economy: parseWeeklyEconomy(value.economy),
    fetchedAt: now,
  };
}

/** Shared one-minute snapshot of every weekly race; served stale for up to an hour when the dashboard is down. */
export class DashboardWeeklyClient {
  private cached?: WeeklySnapshot;
  private pending?: Promise<WeeklySnapshot>;
  private retryAfter = 0;
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly now: () => number = Date.now, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/weekly-leaderboards", base);
  }

  public async getWeekly(): Promise<WeeklySnapshot> {
    if (this.cached && this.now() - this.cached.fetchedAt < MAX_CACHE_AGE_MS) return this.cached;
    if (this.pending) return this.pending;
    if (this.now() < this.retryAfter) return this.staleOrThrow();
    this.pending = this.refresh().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private staleOrThrow(cause?: unknown): WeeklySnapshot {
    if (this.cached && this.now() - this.cached.fetchedAt <= MAX_STALE_AGE_MS) return this.cached;
    throw new Error("Dashboard weekly leaderboards temporarily unavailable", { cause });
  }

  private async refresh(): Promise<WeeklySnapshot> {
    try {
      return await dashboardRequest(this.fetcher, this.endpoint, {
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      }, async (response) => {
        if (!response.ok) throw new Error(`Dashboard weekly leaderboards unavailable (HTTP ${response.status})`);
        const body = await readBoundedBody(response, MAX_RESPONSE_BYTES, "Dashboard weekly leaderboards response too large");
        this.cached = parseWeeklyFeed(JSON.parse(body.toString("utf8")), this.now());
        this.retryAfter = 0;
        return this.cached;
      });
    } catch (error) {
      this.retryAfter = this.now() + RETRY_DELAY_MS;
      return this.staleOrThrow(error);
    }
  }
}
