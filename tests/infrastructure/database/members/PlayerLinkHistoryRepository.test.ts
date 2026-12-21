import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { HISTORY_KEEP, PlayerLinkHistoryRepository } from "../../../../src/infrastructure/database/members/PlayerLinkHistoryRepository.js";

function pooled(rows: unknown[] = []) {
  const query = vi.fn((...args: [string, unknown[]?]) => Promise.resolve({ rows, args }));
  return { pool: { query } as unknown as Pool, query };
}

describe("player link history storage (#65)", () => {
  it("creates its table and index idempotently", async () => {
    const { pool, query } = pooled();
    await new PlayerLinkHistoryRepository(pool).initialize();
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_player_link_history");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS");
    expect(sql).toContain("CHECK (event IN ('linked', 'switched', 'unlinked'))");
    expect(sql).not.toMatch(/DROP|ALTER/);
  });

  it("adds an entry and trims the member's history in one parameterized statement", async () => {
    const { pool, query } = pooled();
    await new PlayerLinkHistoryRepository(pool).add("42", { event: "switched", characterName: "  Chani  ", previousName: "Paul" });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toMatch(/WITH added AS \(\s*INSERT/);
    expect(sql).toContain("DELETE FROM bot_player_link_history WHERE id IN");
    expect(values).toEqual(["42", "switched", "Chani", "Paul", HISTORY_KEEP - 1]);
  });

  it("caps names and stores blank names as null", async () => {
    const { pool, query } = pooled();
    await new PlayerLinkHistoryRepository(pool).add("42", { event: "unlinked", characterName: "x".repeat(200), previousName: "   " });
    const values = query.mock.calls[0]![1]!;
    expect(String(values[2])).toHaveLength(64);
    expect(values[3]).toBeNull();
  });

  it("reads the newest entries first", async () => {
    const at = new Date("2027-01-05T10:00:00Z");
    const { pool, query } = pooled([{ event: "linked", character_name: "Paul", previous_name: null, created_at: at }]);
    await expect(new PlayerLinkHistoryRepository(pool).recent("42", 5)).resolves.toEqual([{ event: "linked", characterName: "Paul", previousName: null, at }]);
    expect(String(query.mock.calls[0]![0])).toContain("ORDER BY created_at DESC, id DESC LIMIT $2");
    expect(query.mock.calls[0]![1]).toEqual(["42", 5]);
  });
});
