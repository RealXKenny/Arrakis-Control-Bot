import { postBankRequest } from "./DashboardBankClient.js";

/**
 * The member's season pass on the dashboard (`POST /api/v1/bot/season`, Bearer `DASHBOARD_API_TOKEN`) for `/season`
 * (#134). The dashboard keeps the whole season pass: the season, the member's points and each reward's claim state. It
 * answers the same summary as the Portal's season card, so Discord and the website always agree. Read-only: claiming
 * stays on the dashboard, which checks the linked character before anything is sent to the game.
 *
 * The route answers like the bank routes, so refusals and outages reuse `BankRefusedError` and `BankUnavailableError`
 * (through `postBankRequest`; an older dashboard without the route is `BankUnavailableError("unsupported")`). Every
 * field is validated before it reaches Discord, and reward names are cut to Discord-safe lengths.
 */
export interface SeasonMember {
  userId: string;
  guildId: string;
}

export type SeasonRewardState = "available" | "claiming" | "claimed" | "pending" | "uncertain" | "unavailable";
export type SeasonState = "scheduled" | "active" | "ended" | "archived";

export interface SeasonReward {
  id: string;
  name: string;
  level: number;
  kind: string;
}

export interface SeasonPass {
  season: { id: string; name: string; subtitle: string; number: number; state: SeasonState; startsAt: number; endsAt: number };
  level: number;
  maxLevel: number;
  xp: number;
  levelXp: number;
  /** Points the next level needs, or `null` at the level cap. */
  nextLevelXp: number | null;
  fraction: number;
  nextReward: SeasonReward | null;
  /** Unlocked rewards, lowest level first, with their claim state. */
  rewards: (SeasonReward & { state: SeasonRewardState })[];
  /** Unlocked rewards waiting to be claimed on the dashboard. */
  ready: number;
  claimed: number;
}

export interface SeasonView {
  /** `null` while no season has been published. */
  pass: SeasonPass | null;
  url: string;
}

const SNOWFLAKE = /^\d{15,25}$/;
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
const REWARD_STATES: readonly SeasonRewardState[] = ["available", "claiming", "claimed", "pending", "uncertain", "unavailable"];
const SEASON_STATES: readonly SeasonState[] = ["scheduled", "active", "ended", "archived"];
const MAX_REWARDS = 100;
const MAX_XP = 10_000_000;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

function invalid(): never {
  throw new Error("Invalid dashboard season response");
}

function parseReward(value: unknown): SeasonReward | null {
  if (!record(value) || typeof value.id !== "string" || !ID.test(value.id)) return null;
  const name = text(value.name, 100);
  const level = count(value.level, 100);
  const kind = text(value.kind, 40);
  return name && level !== null && level >= 1 && kind ? { id: value.id, name, level, kind } : null;
}

function parseTime(value: unknown): number {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : invalid();
}

export function parseSeasonPass(value: unknown): SeasonPass | null {
  if (value === null) return null;
  if (!record(value) || !record(value.season) || !Array.isArray(value.rewards) || value.rewards.length > MAX_REWARDS) return invalid();
  const season = value.season;
  const name = text(season.name, 100);
  const number = count(season.number, 100_000);
  const state = SEASON_STATES.find((entry) => entry === season.state);
  if (typeof season.id !== "string" || !ID.test(season.id) || !name || number === null || !state) return invalid();
  const level = count(value.level, 100);
  const maxLevel = count(value.maxLevel, 100);
  const xp = count(value.xp, MAX_XP);
  const levelXp = count(value.levelXp, MAX_XP);
  const nextLevelXp = value.nextLevelXp === null ? null : count(value.nextLevelXp, MAX_XP);
  const ready = count(value.ready, MAX_REWARDS);
  const claimed = count(value.claimed, MAX_REWARDS);
  const fraction = typeof value.fraction === "number" && value.fraction >= 0 && value.fraction <= 1 ? value.fraction : null;
  if (level === null || maxLevel === null || xp === null || levelXp === null || ready === null || claimed === null || fraction === null ||
      (value.nextLevelXp !== null && nextLevelXp === null)) return invalid();
  const nextReward = value.nextReward === null ? null : parseReward(value.nextReward);
  if (value.nextReward !== null && !nextReward) return invalid();
  return {
    season: { id: season.id, name, subtitle: text(season.subtitle, 160) ?? "", number, state, startsAt: parseTime(season.startsAt), endsAt: parseTime(season.endsAt) },
    level,
    maxLevel,
    xp,
    levelXp,
    nextLevelXp,
    fraction,
    nextReward,
    // A reward with an unknown state or a damaged field is left out rather than shown wrongly.
    rewards: value.rewards.flatMap((entry) => {
      const reward = parseReward(entry);
      const rewardState = record(entry) ? REWARD_STATES.find((known) => known === entry.state) : undefined;
      return reward && rewardState ? [{ ...reward, state: rewardState }] : [];
    }),
    ready,
    claimed,
  };
}

/** A link to the dashboard's season pass, only when it points at the configured dashboard (never another host). */
function seasonPageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value, origin);
      if (url.origin === origin && !url.username && !url.password) return url.toString();
    } catch {
      // Fall through to the dashboard's own page.
    }
  }
  return `${origin}/seasons`;
}

export class DashboardSeasonClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/season", base);
    this.origin = base.origin;
  }

  /** The member's own season pass. Only the member who ran the command is ever named. */
  public async view(member: SeasonMember): Promise<SeasonView> {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for the dashboard season pass");
    const body = await postBankRequest(this.fetcher, this.endpoint, this.token, { userId: member.userId, guildId: member.guildId, action: "view" }, 15_000);
    return { pass: parseSeasonPass(body.pass), url: seasonPageUrl(body.url, this.origin) };
  }
}
