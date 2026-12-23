import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** The member's own in-game achievements (`POST /api/v1/bot/game-achievements`). */
export interface GameAchievement { name: string; value: number; goal: number }
export interface GameAchievementsActor { userId: string; guildId: string; username: string; roles: string[] }

export function parseGameAchievements(value: unknown): GameAchievement[] {
  const body = value as { apiVersion?: unknown; status?: unknown; achievements?: unknown } | null;
  if (body?.apiVersion !== "1") throw new Error("Invalid dashboard achievements response");
  if (body.status !== "ok" || !Array.isArray(body.achievements)) return [];
  return body.achievements.slice(0, 13).flatMap((row: unknown) => {
    const { name, value: count, goal } = (row ?? {}) as Record<string, unknown>;
    return typeof name === "string" && name.length <= 40 && typeof count === "number" && typeof goal === "number" ? [{ name, value: count, goal }] : [];
  });
}

export class DashboardGameAchievementsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/game-achievements", base);
  }

  /** An empty list when the member is not linked, or the dashboard has no game database or no such route. */
  public async read(actor: GameAchievementsActor): Promise<GameAchievement[]> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(actor),
    }, async (response) => {
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return [];
      }
      const body = await readBoundedBody(response, 16_000, "Dashboard achievements response too large");
      return parseGameAchievements(JSON.parse(body.toString("utf8")));
    });
  }
}
