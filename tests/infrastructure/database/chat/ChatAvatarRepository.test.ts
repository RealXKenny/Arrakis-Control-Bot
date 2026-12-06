import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { ChatAvatarRepository } from "../../../../src/infrastructure/database/chat/ChatAvatarRepository";

/** A tiny stand-in for the bot_chat_avatars table, enforcing both unique columns. */
function fakePool(onInsert?: (rows: Map<string, number>) => void) {
  const rows = new Map<string, number>();
  const query = vi.fn((sql: string, values: unknown[] = []) => Promise.resolve(answer(sql, values)));
  function answer(sql: string, values: unknown[]) {
    if (sql.startsWith("CREATE")) return { rows: [] };
    if (sql.includes("WHERE player_key")) {
      const avatar = rows.get(values[0] as string);
      return { rows: avatar === undefined ? [] : [{ avatar }] };
    }
    if (sql.includes("BETWEEN")) return { rows: [...rows.values()].filter((avatar) => avatar <= (values[0] as number)).map((avatar) => ({ avatar })) };
    if (sql.startsWith("INSERT")) {
      onInsert?.(rows);
      const [key, avatar] = values as [string, number];
      if (rows.has(key) || [...rows.values()].includes(avatar)) return { rows: [] };
      rows.set(key, avatar);
      return { rows: [{ avatar }] };
    }
    throw new Error(`unexpected ${sql}`);
  }
  return { pool: { query } as unknown as Pool, rows, query };
}

describe("ChatAvatarRepository", () => {
  it("creates its table without a numbered migration", async () => {
    const { pool, query } = fakePool();
    await new ChatAvatarRepository(pool).initialize();
    expect(query.mock.calls[0]![0]).toMatch(/CREATE TABLE IF NOT EXISTS bot_chat_avatars[\s\S]*avatar SMALLINT NOT NULL UNIQUE/);
  });

  it("gives every player a different icon and keeps it", async () => {
    const { pool } = fakePool();
    const repository = new ChatAvatarRepository(pool);
    const picks = new Set<number>();
    for (let player = 0; player < 10; player += 1) {
      const avatar = await repository.assign(`Player#${player}`, 10);
      expect(avatar).toBeGreaterThanOrEqual(1);
      expect(avatar).toBeLessThanOrEqual(10);
      picks.add(avatar!);
    }
    expect(picks.size).toBe(10);
    expect(await repository.assign("Player#3", 10)).toBe(await repository.assign("Player#3", 10));
    expect(await repository.assign("Newcomer#1", 10)).toBeUndefined();
  });

  it("picks again when another shard took the same icon first", async () => {
    let raced = false;
    const { pool, rows } = fakePool((table) => {
      if (raced) return;
      raced = true;
      table.set("Other#1", 1);
    });
    expect(await new ChatAvatarRepository(pool).assign("Keane#1", 2)).toBe(2);
    expect(rows.get("Other#1")).toBe(1);
  });
});
