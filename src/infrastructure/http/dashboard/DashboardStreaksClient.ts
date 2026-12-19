import { postBankRequest } from "./DashboardBankClient.js";

/**
 * Daily login streaks on the dashboard (`POST /api/v1/bot/streaks`, Bearer `DASHBOARD_API_TOKEN`) for `/daily` (#72).
 * The streak is the dashboard's own: a character seen in the game on a streak day (4:00 AM Eastern to 4:00 AM) keeps it
 * going, so Discord and the dashboard always show the same count. Collecting uses the dashboard's claim markers, so each
 * streak day pays into the player bank once whichever side collects it.
 *
 * The route answers like the bank routes, so refusals and outages reuse `BankRefusedError` and `BankUnavailableError`
 * (through `postBankRequest`). Every field is validated before it reaches Discord, and Solaris stay decimal strings.
 */
export interface StreakMember {
  userId: string;
  guildId: string;
  username: string;
  roleIds: readonly string[];
}

export interface StreakReward {
  /** The streak day (YYYY-MM-DD). */
  day: string;
  streak: number;
  amount: string;
  state: "available" | "claimed";
}

export interface StreakView {
  linked: boolean;
  /** Days in a row, counting today when played today; 0 when the streak has lapsed. */
  streak: number;
  best: number;
  playedToday: boolean;
  /** What the next streak day pays. */
  nextReward: string;
  rewards: StreakReward[];
  /** When the running streak day ends (the next 4:00 AM Eastern reboot). */
  dayEndsAt: number;
  /** Rewards can only be collected while the dashboard's bank is open. */
  bankOpen: boolean;
  url: string;
}

export interface StreakCollection {
  days: number;
  amount: string;
  /** The bank filled up before every day was collected; the rest wait. */
  full: boolean;
}

const SNOWFLAKE = /^\d{15,25}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,15}$/;
const MAX_REWARDS = 60;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max = 100_000): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;

function invalid(): never {
  throw new Error("Invalid dashboard streak response");
}

function parseReward(value: unknown): StreakReward | null {
  if (!record(value) || typeof value.day !== "string" || !DAY.test(value.day) || typeof value.amount !== "string" || !AMOUNT.test(value.amount)) return null;
  const streak = count(value.streak);
  if (streak === null || (value.state !== "available" && value.state !== "claimed")) return null;
  return { day: value.day, streak, amount: value.amount, state: value.state };
}

export function parseStreakView(body: Record<string, unknown>, origin: string): StreakView {
  const view = body.streak;
  const day = body.day;
  if (!record(view) || !record(day) || typeof view.linked !== "boolean" || typeof view.playedToday !== "boolean" ||
      typeof view.nextReward !== "string" || !AMOUNT.test(view.nextReward) || !Array.isArray(view.rewards) || view.rewards.length > MAX_REWARDS) {
    return invalid();
  }
  const streak = count(view.streak);
  const best = count(view.best);
  const dayEndsAt = count(day.endsAt, Number.MAX_SAFE_INTEGER);
  if (streak === null || best === null || dayEndsAt === null) return invalid();
  return {
    linked: view.linked,
    streak,
    best,
    playedToday: view.playedToday,
    nextReward: view.nextReward,
    rewards: view.rewards.map(parseReward).filter((entry): entry is StreakReward => entry !== null),
    dayEndsAt,
    bankOpen: body.bankOpen === true,
    url: streakPageUrl(body.url, origin),
  };
}

/** A link to the dashboard's Daily streak tab, only when it points at the configured dashboard (never another host). */
function streakPageUrl(value: unknown, origin: string): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value, origin);
      if (url.origin === origin && !url.username && !url.password) return url.toString();
    } catch {
      // Fall through to the dashboard's own tab.
    }
  }
  return `${origin}/playtime?tab=streak`;
}

export class DashboardStreaksClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/streaks", base);
    this.origin = base.origin;
  }

  public async view(member: StreakMember): Promise<StreakView> {
    const body = await this.post({ ...this.memberFields(member), action: "view" }, 15_000);
    return parseStreakView(body, this.origin);
  }

  /**
   * Collects every earned, uncollected streak day into the member's bank. Safe to repeat: the dashboard marks each
   * character and streak day once, so a retry or a second command pays nothing twice.
   */
  public async collect(member: StreakMember): Promise<{ collected: StreakCollection; view: StreakView }> {
    const body = await this.post({ ...this.memberFields(member), action: "collect" }, 30_000);
    const collected = body.collected;
    if (!record(collected) || typeof collected.amount !== "string" || !AMOUNT.test(collected.amount) || typeof collected.full !== "boolean") return invalid();
    const days = count(collected.days, 1_000);
    if (days === null) return invalid();
    return { collected: { days, amount: collected.amount, full: collected.full }, view: parseStreakView(body, this.origin) };
  }

  private memberFields(member: StreakMember) {
    if (!SNOWFLAKE.test(member.userId) || !SNOWFLAKE.test(member.guildId)) throw new Error("Invalid member for dashboard streaks");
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
