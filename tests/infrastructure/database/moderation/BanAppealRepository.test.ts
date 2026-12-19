import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { BanAppealRepository } from "../../../../src/infrastructure/database/moderation/BanAppealRepository.js";

/** A pool that answers each query in turn from `answers`, recording the SQL and values. */
function pooled(answers: Array<{ rows: unknown[] }>) {
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>>(() => Promise.resolve(answers.shift() ?? { rows: [] }));
  return { pool: { query } as unknown as Pool, query };
}

const bannedAt = new Date("2027-01-05T10:00:00.123Z");
const appealRow = { id: "7", guild_id: "g", user_id: "u", banned_at: bannedAt, answer: "sorry", status: "pending", message_id: null, created_at: bannedAt, decided_by: null, decided_at: null };

describe("ban appeal storage (#54)", () => {
  it("creates its tables idempotently, with one pending appeal per member enforced by the database", async () => {
    const { pool, query } = pooled([]);
    await new BanAppealRepository(pool).initialize();
    const sql = query.mock.calls.map(([text]) => text).join("\n");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_appealable_bans");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_ban_appeals");
    expect(sql).toContain("CREATE UNIQUE INDEX IF NOT EXISTS bot_ban_appeals_one_pending ON bot_ban_appeals (guild_id, user_id) WHERE status = 'pending'");
    expect(sql).not.toMatch(/DROP|ALTER/);
  });

  it("records a ban with a millisecond timestamp and replaces an older one", async () => {
    const { pool, query } = pooled([{ rows: [{ guild_id: "g", user_id: "u", reason: "spam", banned_by: "s", banned_at: bannedAt }] }]);
    const ban = await new BanAppealRepository(pool).recordBan({ guildId: "g", userId: "u", reason: "spam", bannedBy: "s" });
    expect(ban).toEqual({ guildId: "g", userId: "u", reason: "spam", bannedBy: "s", bannedAt });
    expect(query.mock.calls[0]![0]).toContain("date_trunc('milliseconds', NOW())");
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT (guild_id, user_id) DO UPDATE");
  });

  it("maps appeal rows and returns null when a member already has one waiting", async () => {
    const { pool, query } = pooled([{ rows: [appealRow] }, { rows: [] }]);
    const repository = new BanAppealRepository(pool);
    const created = await repository.create({ guildId: "g", userId: "u", bannedAt, answer: "sorry" });
    expect(created).toMatchObject({ id: 7, guildId: "g", userId: "u", status: "pending", messageId: null });
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT (guild_id, user_id) WHERE status = 'pending' DO NOTHING");
    expect(await repository.create({ guildId: "g", userId: "u", bannedAt, answer: "again" })).toBeNull();
  });

  it("only decides a pending appeal, and only reopens an accepted one", async () => {
    const { pool, query } = pooled([{ rows: [] }]);
    const repository = new BanAppealRepository(pool);
    expect(await repository.decide(7, "declined", "s")).toBeNull();
    expect(query.mock.calls[0]![0]).toContain("WHERE id = $1 AND status = 'pending'");
    await repository.reopen(7);
    expect(query.mock.calls[1]![0]).toContain("WHERE id = $1 AND status = 'accepted'");
    await repository.discard(7);
    expect(query.mock.calls[2]![0]).toContain("DELETE FROM bot_ban_appeals WHERE id = $1 AND status = 'pending'");
  });

  it("counts appeals as a number", async () => {
    const { pool } = pooled([{ rows: [{ count: "3" }] }]);
    expect(await new BanAppealRepository(pool).countAppeals("g", "u")).toBe(3);
  });
});
