import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { CHAT_AVATAR_IDLE_DAYS, ChatAvatarRepository } from "../../../../src/infrastructure/database/chat/ChatAvatarRepository.js";

const DAY_MS = 24 * 60 * 60_000;

interface Row {
  avatar: number;
  lastSeen: number;
}

/** A tiny stand-in for the bot_chat_avatars table, enforcing both unique columns, with a movable clock. */
function fakePool(hooks: { onInsert?: (rows: Map<string, Row>) => void; onReclaim?: (rows: Map<string, Row>) => void } = {}) {
  const rows = new Map<string, Row>();
  const clock = { now: 1_000 * DAY_MS };
  const query = vi.fn((sql: string, values: unknown[] = []) => Promise.resolve(answer(sql, values)));
  function answer(sql: string, values: unknown[]) {
    if (sql.startsWith("CREATE") || sql.startsWith("ALTER")) return { rows: [] };
    if (sql.startsWith("UPDATE bot_chat_avatars SET last_seen_at=now() WHERE player_key=$1")) {
      const row = rows.get(values[0] as string);
      if (!row) return { rows: [] };
      row.lastSeen = clock.now;
      return { rows: [{ avatar: row.avatar }] };
    }
    if (sql.startsWith("SELECT avatar") && sql.includes("BETWEEN")) {
      return { rows: [...rows.values()].filter((row) => row.avatar <= (values[0] as number)).map((row) => ({ avatar: row.avatar })) };
    }
    if (sql.startsWith("INSERT")) {
      hooks.onInsert?.(rows);
      const [key, avatar] = values as [string, number];
      if (rows.has(key) || [...rows.values()].some((row) => row.avatar === avatar)) return { rows: [] };
      rows.set(key, { avatar, lastSeen: clock.now });
      return { rows: [{ avatar }] };
    }
    if (sql.startsWith("UPDATE bot_chat_avatars SET player_key=$1")) {
      hooks.onReclaim?.(rows);
      const [key, count, idleDays] = values as [string, number, number];
      const cutoff = clock.now - idleDays * DAY_MS;
      const oldest = [...rows.entries()]
        .filter(([, row]) => row.avatar <= count && row.lastSeen < cutoff)
        .sort(([, a], [, b]) => a.lastSeen - b.lastSeen || a.avatar - b.avatar)[0];
      if (!oldest) return { rows: [] };
      if (rows.has(key)) throw Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });
      rows.delete(oldest[0]);
      rows.set(key, { avatar: oldest[1].avatar, lastSeen: clock.now });
      return { rows: [{ avatar: oldest[1].avatar }] };
    }
    throw new Error(`unexpected ${sql}`);
  }
  return { pool: { query } as unknown as Pool, rows, query, clock };
}

describe("ChatAvatarRepository", () => {
  it("creates its table and last-seen column without a numbered migration", async () => {
    const { pool, query } = fakePool();
    await new ChatAvatarRepository(pool).initialize();
    const statements = query.mock.calls.map((call) => call[0]);
    expect(statements[0]).toMatch(/CREATE TABLE IF NOT EXISTS bot_chat_avatars[\s\S]*avatar SMALLINT NOT NULL UNIQUE/);
    expect(statements[1]).toMatch(/ALTER TABLE bot_chat_avatars ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/);
    expect(statements[2]).toMatch(/CREATE INDEX IF NOT EXISTS .* ON bot_chat_avatars \(last_seen_at\)/);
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
  });

  it("gives no icon when every owner spoke recently", async () => {
    const { pool, rows, clock } = fakePool();
    const repository = new ChatAvatarRepository(pool);
    await repository.assign("A#1", 2);
    await repository.assign("B#1", 2);
    clock.now += (CHAT_AVATAR_IDLE_DAYS - 1) * DAY_MS;
    expect(await repository.assign("Newcomer#1", 2)).toBeUndefined();
    expect([...rows.keys()].sort()).toEqual(["A#1", "B#1"]);
  });

  it("hands the longest-quiet player's icon to a new player once every icon is taken", async () => {
    const { pool, rows, clock } = fakePool();
    const repository = new ChatAvatarRepository(pool);
    const a = await repository.assign("A#1", 3);
    clock.now += DAY_MS;
    const b = await repository.assign("B#1", 3);
    clock.now += DAY_MS;
    await repository.assign("C#1", 3);
    clock.now += CHAT_AVATAR_IDLE_DAYS * DAY_MS;
    // A speaks again, so B is now the longest quiet.
    expect(await repository.assign("A#1", 3)).toBe(a);
    expect(await repository.assign("Newcomer#1", 3)).toBe(b);
    expect(rows.has("B#1")).toBe(false);
    expect(await repository.assign("Newcomer#1", 3)).toBe(b);
    // B comes back: C is the only idle owner left, so B takes C's icon.
    const c = rows.get("C#1")!.avatar;
    clock.now += DAY_MS;
    expect(await repository.assign("B#1", 3)).toBe(c);
    expect(new Set([...rows.values()].map((row) => row.avatar)).size).toBe(rows.size);
  });

  it("uses a free icon before taking anyone's", async () => {
    const { pool, rows, clock } = fakePool();
    const repository = new ChatAvatarRepository(pool);
    await repository.assign("A#1", 2);
    clock.now += (CHAT_AVATAR_IDLE_DAYS + 5) * DAY_MS;
    await repository.assign("B#1", 2);
    expect(rows.has("A#1")).toBe(true);
    expect(rows.size).toBe(2);
  });

  it("picks again when another shard took the same icon first", async () => {
    let raced = false;
    const { pool, rows } = fakePool({
      onInsert: (table) => {
        if (raced) return;
        raced = true;
        table.set("Other#1", { avatar: 1, lastSeen: 0 });
      },
    });
    expect(await new ChatAvatarRepository(pool).assign("Keane#1", 2)).toBe(2);
    expect(rows.get("Other#1")?.avatar).toBe(1);
  });

  it("keeps the icon another shard gave the same player while it was reclaiming", async () => {
    let raced = false;
    const { pool, rows, clock } = fakePool({
      onReclaim: (table) => {
        if (raced) return;
        raced = true;
        // Another shard hands A's icon to Keane first; this shard then hits the primary key on B's row.
        const a = table.get("A#1")!;
        table.delete("A#1");
        table.set("Keane#1", { avatar: a.avatar, lastSeen: clock.now });
      },
    });
    const repository = new ChatAvatarRepository(pool);
    const a = await repository.assign("A#1", 2);
    await repository.assign("B#1", 2);
    clock.now += (CHAT_AVATAR_IDLE_DAYS + 1) * DAY_MS;
    expect(await repository.assign("Keane#1", 2)).toBe(a);
    expect([...rows.keys()].sort()).toEqual(["B#1", "Keane#1"]);
  });

  it("passes other database errors on", async () => {
    const query = vi.fn((sql: string) => {
      if (sql.startsWith("UPDATE bot_chat_avatars SET player_key")) return Promise.reject(new Error("permission denied"));
      if (sql.startsWith("SELECT")) return Promise.resolve({ rows: [{ avatar: 1 }] });
      return Promise.resolve({ rows: [] });
    });
    await expect(new ChatAvatarRepository({ query } as unknown as Pool).assign("Keane#1", 1)).rejects.toThrow("permission denied");
  });
});
