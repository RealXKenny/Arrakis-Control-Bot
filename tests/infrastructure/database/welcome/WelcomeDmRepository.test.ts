import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { WelcomeDmRepository } from "../../../../src/infrastructure/database/welcome/WelcomeDmRepository.js";

describe("welcome DM storage (#101)", () => {
  it("creates its table idempotently", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new WelcomeDmRepository({ query } as unknown as Pool).initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_welcome_dms");
  });

  it("claims a send in one statement that refuses opted-out and recently welcomed accounts", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ user_id: "u" }], rowCount: 1 }).mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const storage = new WelcomeDmRepository({ query } as unknown as Pool);
    expect(await storage.claimSend("u", new Date(100_000), 60_000)).toBe(true);
    expect(await storage.claimSend("u", new Date(100_000), 60_000)).toBe(false);
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toContain("bot_welcome_dms.opted_out = FALSE");
    expect(sql).toContain("RETURNING user_id");
    expect(params).toEqual(["u", new Date(100_000), new Date(40_000)]);
  });

  it("keeps the opt-out per account and reads unknown accounts as not opted out", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    const storage = new WelcomeDmRepository({ query } as unknown as Pool);
    await storage.setOptedOut("u", true);
    expect(query.mock.calls[0]![1]).toEqual(["u", true]);
    expect(await storage.optedOut("x")).toBe(false);
  });
});
