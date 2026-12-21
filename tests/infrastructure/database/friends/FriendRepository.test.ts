import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { FriendRepository } from "../../../../src/infrastructure/database/friends/FriendRepository.js";

const player = { key: "id:101", name: "Chani", ids: ["101", "9001"] };
const followRow = { id: "7", player_key: "id:101", player_name: "Chani", muted: false };

/** A pool whose connection answers each query in turn from `answers`, recording the SQL. */
function pooled(answers: Array<{ rows: unknown[]; rowCount?: number }>) {
  const query = vi.fn((sql: string) => Promise.resolve(/^(BEGIN|COMMIT|ROLLBACK)|pg_advisory_xact_lock/.test(sql) ? { rows: [] } : answers.shift() ?? { rows: [] }));
  const release = vi.fn();
  const pool = { query, connect: vi.fn().mockResolvedValue({ query, release }) } as unknown as Pool;
  return { pool, query, release };
}

describe("friend storage (#67)", () => {
  it("creates its tables idempotently", async () => {
    const { pool, query } = pooled([]);
    await new FriendRepository(pool).initialize();
    const sql = query.mock.calls.map(([text]) => text as string).join("\n");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_friend_follows");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_friend_hidden");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_friend_settings");
    expect(sql).not.toMatch(/DROP|ALTER/);
  });

  it("follows under a per-member lock: hidden first, then existing, then the limit", async () => {
    const hidden = pooled([{ rows: [{ "?column?": 1 }] }]);
    expect(await new FriendRepository(hidden.pool).follow("g", "u", player, 20)).toEqual({ kind: "hidden" });
    expect(hidden.query.mock.calls.some(([sql]) => String(sql).includes("pg_advisory_xact_lock"))).toBe(true);
    expect(hidden.query.mock.calls.at(-1)![0]).toBe("ROLLBACK");

    const existing = pooled([{ rows: [] }, { rows: [{ ...followRow, was_muted: true }] }]);
    expect(await new FriendRepository(existing.pool).follow("g", "u", player, 20)).toMatchObject({ kind: "exists", unmuted: true, follow: { id: 7 } });

    const full = pooled([{ rows: [] }, { rows: [] }, { rows: [{ count: "20" }] }]);
    expect(await new FriendRepository(full.pool).follow("g", "u", player, 20)).toEqual({ kind: "limit" });

    const fresh = pooled([{ rows: [] }, { rows: [] }, { rows: [{ count: "3" }] }, { rows: [followRow] }]);
    expect(await new FriendRepository(fresh.pool).follow("g", "u", player, 20)).toEqual({ kind: "added", follow: { id: 7, playerKey: "id:101", playerName: "Chani", muted: false } });
    expect(fresh.query.mock.calls.at(-1)![0]).toBe("COMMIT");
    expect(fresh.release).toHaveBeenCalledWith(false);
  });

  it("hides a character and removes every follow of it in one transaction", async () => {
    const { pool, query } = pooled([{ rows: [] }, { rows: [], rowCount: 2 }]);
    expect(await new FriendRepository(pool).hide("g", "u", ["101"])).toBe(2);
    const sql = query.mock.calls.map(([text]) => String(text));
    expect(sql[0]).toBe("BEGIN");
    expect(sql.find((text) => text.startsWith("DELETE"))).toContain("player_ids && $2::text[]");
    expect(sql.at(-1)).toBe("COMMIT");
  });

  it("claims alerts in one statement that skips muted, paused, hidden and recently alerted follows", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: "7", user_id: "u", player_name: "Chani" }] });
    const storage = new FriendRepository({ query } as unknown as Pool);
    expect(await storage.claimAlerts("g", [], 30)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect(await storage.claimAlerts("g", ["id:101"], 30)).toEqual([{ followId: 7, userId: "u", playerName: "Chani" }]);
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toMatch(/^UPDATE bot_friend_follows f SET last_alert_at = NOW\(\)/);
    expect(sql).toContain("NOT f.muted");
    expect(sql).toContain("make_interval(mins => $3::int)");
    expect(sql).toContain("s.alerts_off");
    expect(sql).toContain("h.player_ids && f.player_ids");
    expect(query.mock.calls[0]![1]).toEqual(["g", ["id:101"], 30]);
  });

  it("changes only the member's own follows", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const storage = new FriendRepository({ query } as unknown as Pool);
    expect(await storage.setMuted("g", "u", 7, true)).toBeNull();
    expect(String(query.mock.calls[0]![0])).toContain("user_id = $2 AND id = $3");
    expect(await storage.unfollow("g", "u", "id:101")).toBeNull();
    expect(String(query.mock.calls[1]![0])).toContain("user_id = $2 AND player_key = $3");
  });
});
