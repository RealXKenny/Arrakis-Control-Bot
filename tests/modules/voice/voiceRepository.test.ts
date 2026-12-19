import type { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { VoiceRepository, type VoiceRoom } from "../../../src/infrastructure/database/voice/VoiceRepository.js";

it("creates durable tables with one room per owner and unique Discord channel IDs", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  await new VoiceRepository({ query } as unknown as Pool).initialize();
  const sql = query.mock.calls[0][0];
  expect(sql).toContain("PRIMARY KEY (guild_id, owner_id)");
  expect(sql).toContain("channel_id TEXT UNIQUE");
  expect(sql).toContain("creation_key TEXT NOT NULL UNIQUE");
  expect(sql).toContain("role_permissions JSONB");
});

it("uses parameterized reservations and does not overwrite an existing owner", async () => {
  const query = vi.fn().mockResolvedValueOnce({ rows: [{ owner_id: "owner" }] }).mockResolvedValueOnce({ rows: [] });
  const repo = new VoiceRepository({ query } as unknown as Pool);
  const room: VoiceRoom = { guild_id: "guild", owner_id: "owner", channel_id: null, category_id: "category", creation_key: "jtc-id", role_permissions: [] };
  await expect(repo.reserve(room)).resolves.toBe(true);
  await expect(repo.reserve(room)).resolves.toBe(false);
  expect(query.mock.calls[0][0]).toContain("ON CONFLICT (guild_id, owner_id) DO NOTHING");
  expect(query.mock.calls[0][1]).toEqual(["guild", "owner", "category", "jtc-id", "[]", null, 0]);
  await repo.attach(room, "channel");
  await repo.remove(room);
  expect(query.mock.calls[2][1]).toEqual(["jtc-id", "channel"]);
  expect(query.mock.calls[3][1]).toEqual(["jtc-id"]);
});

it("adds squad template storage without changing existing columns, and caps templates in the same statement", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const repo = new VoiceRepository({ query } as unknown as Pool);
  await repo.initialize();
  const sql = query.mock.calls[0][0];
  expect(sql).toContain("ADD COLUMN IF NOT EXISTS template_name TEXT");
  expect(sql).toContain("ADD COLUMN IF NOT EXISTS user_limit INTEGER NOT NULL DEFAULT 0");
  expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_voice_templates");
  expect(sql).toContain("CHECK (user_limit BETWEEN 1 AND 99)");
  await expect(repo.saveTemplate({ guild_id: "guild", join_channel_id: "squad", name: "Squad", user_limit: 4 })).resolves.toBe(false);
  expect(query.mock.calls[1][0]).toContain("COUNT(*)");
  expect(query.mock.calls[1][0]).toContain("WHERE bot_voice_templates.guild_id = EXCLUDED.guild_id");
  expect(query.mock.calls[1][1]).toEqual(["guild", "squad", "Squad", 4, 10]);
  await repo.reserve({ guild_id: "guild", owner_id: "owner", channel_id: null, category_id: "category", creation_key: "jtc-x", role_permissions: [], template_name: "Squad", user_limit: 4 });
  expect(query.mock.calls[2][1]).toEqual(["guild", "owner", "category", "jtc-x", "[]", "Squad", 4]);
  await expect(repo.removeTemplate("guild", "squad")).resolves.toBe(false);
  expect(query.mock.calls[3][1]).toEqual(["guild", "squad"]);
});
