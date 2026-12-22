import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { watchSlowQueries } from "../../../src/infrastructure/database/slowQueryLog.js";

describe("slow query log", () => {
  it("reports only slow statements, without their values", async () => {
    const pool = { query: vi.fn(() => Promise.resolve({ rows: [] })) } as unknown as Pool;
    const report = vi.fn();
    const times = [0, 50, 100, 1_300];
    watchSlowQueries(pool, 1_000, report, () => times.shift()!);
    await pool.query("SELECT 1");
    await pool.query("SELECT *\n  FROM members WHERE id = $1", ["secret"]);
    expect(report.mock.calls).toEqual([[1_200, "SELECT * FROM members WHERE id = $1"]]);
  });

  it("leaves the pool alone when turned off", () => {
    const query = vi.fn();
    const pool = { query } as unknown as Pool;
    watchSlowQueries(pool, 0, vi.fn());
    expect(pool.query).toBe(query);
  });
});
