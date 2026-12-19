import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { MonthlyLeaderboardRepository } from "../../../../src/infrastructure/database/leaderboards/MonthlyLeaderboardRepository.js";

function pooled(answers: Array<{ rows: unknown[]; rowCount?: number }>) {
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>>(() => Promise.resolve(answers.shift() ?? { rows: [] }));
  return { pool: { query } as unknown as Pool, query };
}

describe("monthly leaderboard snapshots (#59)", () => {
  it("creates its table idempotently with one row per month", async () => {
    const { pool, query } = pooled([]);
    await new MonthlyLeaderboardRepository(pool).initialize();
    const sql = query.mock.calls[0]![0];
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_monthly_leaderboards");
    expect(sql).toContain("month TEXT PRIMARY KEY");
  });

  it("keeps the first snapshot of a month", async () => {
    const { pool, query } = pooled([{ rows: [{ month: "2027-01" }] }, { rows: [] }]);
    const repository = new MonthlyLeaderboardRepository(pool);
    const takenAt = new Date("2027-01-01T00:05:00Z");
    expect(await repository.save("2027-01", { pvp: { Ana: { kills: 1, deaths: 0 } } }, takenAt)).toBe(true);
    expect(await repository.save("2027-01", {}, takenAt)).toBe(false);
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT DO NOTHING");
    expect(query.mock.calls[0]![1]).toEqual(["2027-01", JSON.stringify({ pvp: { Ana: { kills: 1, deaths: 0 } } }), takenAt]);
  });

  it("reads a month back, and null for a month without a snapshot", async () => {
    const takenAt = new Date("2027-01-01T00:05:00Z");
    const { pool } = pooled([{ rows: [{ month: "2027-01", boards: { solaris: {} }, taken_at: takenAt, posted_at: null }] }, { rows: [] }]);
    const repository = new MonthlyLeaderboardRepository(pool);
    expect(await repository.get("2027-01")).toEqual({ month: "2027-01", boards: { solaris: {} }, takenAt, postedAt: null });
    expect(await repository.get("2026-12")).toBeNull();
  });

  it("marks a month posted and prunes older months", async () => {
    const { pool, query } = pooled([{ rows: [] }, { rows: [], rowCount: 2 }]);
    const repository = new MonthlyLeaderboardRepository(pool);
    const at = new Date();
    await repository.markPosted("2026-12", at);
    expect(query.mock.calls[0]![1]).toEqual(["2026-12", at]);
    expect(await repository.pruneBefore("2026-12")).toBe(2);
    expect(query.mock.calls[1]![0]).toContain("month < $1");
  });
});
