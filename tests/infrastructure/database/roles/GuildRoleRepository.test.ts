import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { GuildRoleRepository } from "../../../../src/infrastructure/database/roles/GuildRoleRepository.js";

describe("guild role storage (#70)", () => {
  it("creates its tables idempotently, one role per in-game guild and each Discord role once", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new GuildRoleRepository({ query } as unknown as Pool).initialize();
    const sql = query.mock.calls[0]![0] as string;
    expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(3);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_guild_layout");
    expect(sql).toContain("PRIMARY KEY (guild_id, kind)");
    expect(sql).toContain("PRIMARY KEY (guild_id, game_guild_id)");
    expect(sql).toContain("role_id TEXT NOT NULL UNIQUE");
  });

  it("refuses a second role for the same guild and reads settings with defaults", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    const storage = new GuildRoleRepository({ query } as unknown as Pool);
    expect(await storage.save("g", { gameGuildId: "7", roleId: "r", name: "Sand" })).toBe(false);
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT DO NOTHING");
    expect(await storage.settings("g")).toEqual({ enabled: null, minMembers: null });
    query.mockResolvedValueOnce({ rows: [{ enabled: false, min_members: "5" }] });
    expect(await storage.settings("g")).toEqual({ enabled: false, minMembers: 5 });
    await storage.saveSettings("g", { enabled: true, minMembers: null }, "staff");
    expect(query.mock.calls.at(-1)![1]).toEqual(["g", true, null, "staff"]);
  });

  it("records the divider and category it made, one of each per server", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const storage = new GuildRoleRepository({ query } as unknown as Pool);
    expect(await storage.layout("g", "role-divider")).toBeNull();
    query.mockResolvedValueOnce({ rows: [{ discord_id: "d1" }] });
    expect(await storage.layout("g", "role-divider")).toBe("d1");
    await storage.saveLayout("g", "chat-category", "c1");
    expect(query.mock.calls.at(-1)![0]).toContain("ON CONFLICT (guild_id, kind) DO UPDATE");
    expect(query.mock.calls.at(-1)![1]).toEqual(["g", "chat-category", "c1"]);
    await storage.forgetLayout("g", "chat-category");
    expect(query.mock.calls.at(-1)![1]).toEqual(["g", "chat-category"]);
  });
});
