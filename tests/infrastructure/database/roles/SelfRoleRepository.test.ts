import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { SelfRoleRepository } from "../../../../src/infrastructure/database/roles/SelfRoleRepository.js";

describe("self role storage", () => {
  it("creates its table idempotently and maps rows", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ role_id: "1", category: "Events", emoji: "🎉", description: null, position: 1, hidden: false }] });
    const storage = new SelfRoleRepository({ query } as unknown as Pool);
    await storage.initialize();
    expect(query.mock.calls[0][0]).toContain("CREATE TABLE IF NOT EXISTS bot_self_roles");
    expect(await storage.list("9")).toEqual([{ roleId: "1", category: "Events", emoji: "🎉", description: null, position: 1, hidden: false }]);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("WHERE guild_id = $1"), ["9"]);
  });

  it("uses parameterized upserts that show a saved role again or hide a built-in one", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    const storage = new SelfRoleRepository({ query } as unknown as Pool);
    await storage.save("9", { roleId: "1", category: "Events", emoji: null, description: "Game nights" });
    expect(query).toHaveBeenLastCalledWith(expect.stringMatching(/ON CONFLICT \(guild_id, role_id\) DO UPDATE[\s\S]*hidden = FALSE/), ["9", "1", "Events", null, "Game nights", 0]);
    await storage.hide("9", "2", "Playstyle");
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("hidden = TRUE"), ["9", "2", "Playstyle"]);
    expect(await storage.delete("9", "1")).toBe(true);
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await storage.delete("9", "3")).toBe(false);
  });
});
