import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { WarningRepository } from "../../../../src/infrastructure/database/moderation/WarningRepository.js";

const row = { id: "7", guild_id: "g", user_id: "u", moderator_id: "m", points: 2, reason: "Spam", created_at: new Date(1_000), removed_at: null, removed_by: null };

describe("warning storage", () => {
  it("creates its table idempotently", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new WarningRepository({ query } as unknown as Pool).initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_member_warnings");
    expect(query.mock.calls[0]![0]).toContain("CHECK (points BETWEEN 1 AND 10)");
  });

  it("adds a warning under a per-member lock and returns the points before and after", async () => {
    const client = {
      query: vi.fn((sql: string, _values?: unknown[]) => {
        void _values;
        if (sql.includes("SUM(points)")) return Promise.resolve({ rows: [{ points: 3 }] });
        if (sql.startsWith("INSERT")) return Promise.resolve({ rows: [row] });
        return Promise.resolve({ rows: [] });
      }),
      release: vi.fn(),
    };
    const storage = new WarningRepository({ connect: () => Promise.resolve(client) } as unknown as Pool);
    const added = await storage.add({ guildId: "g", userId: "u", moderatorId: "m", points: 2, reason: "Spam" }, 30);
    expect(added).toEqual({ before: 3, total: 5, warning: { id: 7, guildId: "g", userId: "u", moderatorId: "m", points: 2, reason: "Spam", createdAt: new Date(1_000), removedAt: null, removedBy: null } });
    const statements = client.query.mock.calls.map(([sql]) => sql);
    expect(statements[0]).toBe("BEGIN");
    expect(statements[1]).toContain("pg_advisory_xact_lock");
    expect(client.query.mock.calls[1]![1]).toEqual(["member-warnings:g:u"]);
    expect(client.query.mock.calls[2]![1]).toEqual(["g", "u", 30]);
    expect(statements.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("rolls back and rethrows when the insert fails", async () => {
    const client = { query: vi.fn((sql: string) => (sql.startsWith("INSERT") ? Promise.reject(new Error("boom")) : Promise.resolve({ rows: [{ points: 0 }] }))), release: vi.fn() };
    const storage = new WarningRepository({ connect: () => Promise.resolve(client) } as unknown as Pool);
    await expect(storage.add({ guildId: "g", userId: "u", moderatorId: "m", points: 1, reason: "x" }, 30)).rejects.toThrow("boom");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("reads history and removes a warning only once", async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes("SUM(points)")) return Promise.resolve({ rows: [{ points: 2 }] });
      if (sql.includes("COUNT(*)")) return Promise.resolve({ rows: [{ count: "4" }] });
      return Promise.resolve({ rows: [row] });
    });
    const storage = new WarningRepository({ query } as unknown as Pool);
    const history = await storage.history("g", "u", 30, 15);
    expect(history).toMatchObject({ activePoints: 2, totalCount: 4 });
    expect(history.warnings[0]!.id).toBe(7);
    expect(await storage.remove("g", 7, "m")).toMatchObject({ id: 7 });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("removed_at IS NULL RETURNING"), ["g", 7, "m"]);
    query.mockImplementationOnce(() => Promise.resolve({ rows: [] }));
    expect(await storage.remove("g", 7, "m")).toBeNull();
  });
});
