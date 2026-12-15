import { dashboardRequest } from "./dashboardRequest.js";
/**
 * Reports Discord community achievements to the dashboard (`POST /api/v1/bot/achievements`, Bearer
 * `DASHBOARD_API_TOKEN`) so their Solaris rewards are credited to the member's player bank. The dashboard owns the
 * amounts (`ACHIEVEMENT_TIER_REWARDS`) and never pays an achievement twice, so the bot sends every achievement the
 * member has unlocked so far. Every field of the answer is validated before it reaches Discord.
 */
export type AchievementRewardState = "paid" | "waiting" | "none";

export interface AchievementReward {
  id: string;
  state: AchievementRewardState;
  /** Whole Solaris; `null` when the achievement's tier has no reward. */
  amount: string | null;
}

export interface AchievementRewardsResult {
  rewards: AchievementReward[];
  /** The member's Achievements page on the dashboard. */
  url: string | null;
}

/** The dashboard refused the report: restricted member, another server, busy, or an older dashboard. */
export class AchievementRewardsRefusedError extends Error {
  public constructor(public readonly reason: "restricted" | "wrong-guild" | "busy" | "unsupported" | "failed") {
    super(`Achievement rewards refused (${reason})`);
  }
}

const STATES = new Set<AchievementRewardState>(["paid", "waiting", "none"]);
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SOLARIS = /^[1-9][0-9]{0,14}$/;
const MAX_RESPONSE_BYTES = 16_384;
const MAX_IDS = 64;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAchievementRewards(value: unknown, origin: string): AchievementRewardsResult {
  if (!record(value) || value.ok !== true || value.apiVersion !== "1" || !Array.isArray(value.rewards) || value.rewards.length > MAX_IDS) {
    throw new Error("Invalid dashboard achievement rewards response");
  }
  const rewards = value.rewards.map((entry: unknown): AchievementReward => {
    if (!record(entry) || typeof entry.id !== "string" || !ID.test(entry.id) || typeof entry.state !== "string" ||
        !STATES.has(entry.state as AchievementRewardState) ||
        !(entry.amount === null || (typeof entry.amount === "string" && SOLARIS.test(entry.amount)))) {
      throw new Error("Invalid dashboard achievement rewards response");
    }
    return { id: entry.id, state: entry.state as AchievementRewardState, amount: entry.amount };
  });
  let url: string | null = null;
  if (typeof value.url === "string" && value.url.length <= 2_000) {
    try {
      const parsed = new URL(value.url);
      url = parsed.protocol === "https:" && parsed.origin === origin && !parsed.username && !parsed.password ? parsed.toString() : null;
    } catch {
      url = null;
    }
  }
  return { rewards, url };
}

export class DashboardAchievementsClient {
  private readonly endpoint: URL;
  public readonly origin: string;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/achievements", base);
    this.origin = base.origin;
  }

  public async report(input: { userId: string; guildId: string; unlocked: readonly string[] }): Promise<AchievementRewardsResult> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ userId: input.userId, guildId: input.guildId, unlocked: input.unlocked.slice(0, MAX_IDS) }),
    }, async (response) => {
      const text = await response.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error("Dashboard achievement rewards response too large");
      let code: unknown;
      try {
        code = (JSON.parse(text) as { code?: unknown }).code;
      } catch {
        code = null;
      }
      if (response.status === 403) throw new AchievementRewardsRefusedError(code === "RESTRICTED" ? "restricted" : code === "WRONG_GUILD" ? "wrong-guild" : "failed");
      // An older dashboard has no such route.
      if (response.status === 404) throw new AchievementRewardsRefusedError("unsupported");
      if (response.status === 429 || response.status === 409 || response.status === 503) throw new AchievementRewardsRefusedError("busy");
      if (!response.ok) throw new AchievementRewardsRefusedError("failed");
      return parseAchievementRewards(JSON.parse(text), this.origin);
    });
  }
}
