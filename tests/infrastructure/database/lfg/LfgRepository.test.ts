import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { LfgRepository } from "../../../../src/infrastructure/database/lfg/LfgRepository.js";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "4", guild_id: "g", channel_id: "c", message_id: "m", host_id: "host", activity: "dungeon", title: "Testing station", note: null,
  spots: 3, role_id: null, member_ids: ["host"], closes_at: new Date(Date.now() + 60_000), closed: false, closed_reason: null, ...overrides,
});

describe("group post storage (#51)", () => {
  it("creates its table idempotently and puts the host in the group", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [row()] });
    const storage = new LfgRepository({ query } as unknown as Pool);
    await storage.initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_lfg_posts");
    const post = await storage.create({ guildId: "g", channelId: "c", hostId: "host", activity: "dungeon", title: "Testing station", note: null, spots: 3, roleId: null, closesAt: new Date() });
    expect(query.mock.calls[1]![0]).toContain("ARRAY[$3]::text[]");
    expect(post).toMatchObject({ id: 4, memberIds: ["host"], closed: false, closedReason: null });
  });

  it("joins in one conditional update that closes the post on the last spot", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [row({ member_ids: ["host", "a", "b"], closed: true, closed_reason: "full" })] });
    const result = await new LfgRepository({ query } as unknown as Pool).join("g", 4, "b");
    const sql = query.mock.calls[0]![0] as string;
    expect(sql).toContain("array_append(member_ids, $3)");
    expect(sql).toContain("cardinality(member_ids) < spots");
    expect(sql).toContain("NOT ($3 = ANY(member_ids))");
    expect(sql).toContain("'full'");
    expect(result).toMatchObject({ kind: "joined", post: { closed: true, closedReason: "full" } });
  });

  it("explains why a join did nothing", async () => {
    const answer = async (current: Record<string, unknown> | null, user = "x") => {
      const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: current ? [row(current)] : [] });
      return (await new LfgRepository({ query } as unknown as Pool).join("g", 4, user)).kind;
    };
    expect(await answer(null)).toBe("missing");
    expect(await answer({ member_ids: ["host", "x"] })).toBe("already-in");
    expect(await answer({ closed: true, closed_reason: "full", member_ids: ["host", "a", "b"] })).toBe("full");
    expect(await answer({ closed: true, closed_reason: "host" })).toBe("closed");
    expect(await answer({ closes_at: new Date(Date.now() - 1_000) })).toBe("closed");
  });

  it("lets members leave but never the host, and closes and expires posts once", async () => {
    const leave = async (current: Record<string, unknown>, user: string) => {
      const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [row(current)] });
      return (await new LfgRepository({ query } as unknown as Pool).leave("g", 4, user)).kind;
    };
    expect(await leave({}, "host")).toBe("host");
    expect(await leave({}, "stranger")).toBe("not-in");
    expect(await leave({ closed: true, member_ids: ["host", "a"] }, "a")).toBe("closed");
    const query = vi.fn().mockResolvedValue({ rows: [row({ closed: true, closed_reason: "expired" })] });
    const storage = new LfgRepository({ query } as unknown as Pool);
    expect((await storage.leave("g", 4, "a")).kind).toBe("left");
    expect(query.mock.calls[0]![0]).toContain("host_id <> $3");
    expect((await storage.claimExpired(["g"], new Date(), 20))[0]).toMatchObject({ closedReason: "expired" });
    expect(query.mock.calls[1]![0]).toContain("FOR UPDATE SKIP LOCKED");
    expect(await storage.close("g", 4)).toMatchObject({ closed: true });
  });
});
