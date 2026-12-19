import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { StormReminderRepository } from "../../../../src/infrastructure/database/storms/StormReminderRepository.js";

/** A pool that answers each query in turn from `answers`, recording the SQL and values. */
function pooled(answers: Array<{ rows: unknown[] }>) {
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>>(() => Promise.resolve(answers.shift() ?? { rows: [] }));
  return { pool: { query } as unknown as Pool, query };
}

describe("storm reminder storage (#58)", () => {
  it("creates its tables idempotently, with the picker's limits as a check", async () => {
    const { pool, query } = pooled([]);
    await new StormReminderRepository(pool).initialize();
    const sql = query.mock.calls.map(([text]) => text).join("\n");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_storm_reminders");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_storm_reminder_claims");
    expect(sql).toContain("cardinality(leads) BETWEEN 1 AND 2");
    expect(sql).toContain("PRIMARY KEY (guild_id, user_id, storm_start, lead_minutes)");
    expect(sql).not.toMatch(/DROP|ALTER/);
  });

  it("reads times largest first and an empty list for members without reminders", async () => {
    const { pool } = pooled([{ rows: [{ leads: [10, 60] }] }, { rows: [] }, { rows: [{ user_id: "u", leads: ["30", "120"] }] }]);
    const repository = new StormReminderRepository(pool);
    expect(await repository.get("g", "u")).toEqual([60, 10]);
    expect(await repository.get("g", "v")).toEqual([]);
    expect(await repository.list("g")).toEqual([{ userId: "u", leads: [120, 30] }]);
  });

  it("upserts a choice and deletes the row for an empty one", async () => {
    const { pool, query } = pooled([]);
    const repository = new StormReminderRepository(pool);
    await repository.set("g", "u", [60, 10]);
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT (guild_id, user_id) DO UPDATE");
    expect(query.mock.calls[0]![1]).toEqual(["g", "u", [60, 10]]);
    await repository.set("g", "u", []);
    expect(query.mock.calls[1]![0]).toMatch(/^DELETE FROM bot_storm_reminders /);
  });

  it("claims with ON CONFLICT DO NOTHING and returns only the new claims", async () => {
    const { pool, query } = pooled([{ rows: [{ lead_minutes: 10 }, { lead_minutes: 60 }] }]);
    const repository = new StormReminderRepository(pool);
    expect(await repository.claim("g", "u", 1_700_000_000_000, [60, 10])).toEqual([60, 10]);
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT DO NOTHING RETURNING lead_minutes");
    expect(query.mock.calls[0]![1]).toEqual(["g", "u", 1_700_000_000_000, [60, 10]]);
    expect(await repository.claim("g", "u", 1, [])).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("prunes claims for older storms only", async () => {
    const { pool, query } = pooled([]);
    await new StormReminderRepository(pool).pruneClaims(5);
    expect(query).toHaveBeenCalledWith("DELETE FROM bot_storm_reminder_claims WHERE storm_start < $1", [5]);
  });
});
