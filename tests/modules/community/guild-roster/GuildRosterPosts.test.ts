import { describe, expect, it, vi } from "vitest";

import { readRosters, rosterMessage, syncRosters, type PostedRoster } from "../../../../src/modules/community/guild-roster/GuildRosterPosts.js";

describe("guild roster posts", () => {
  it("lists officers first and stays within one message", () => {
    const text = rosterMessage({ id: "7", name: "Sand Walkers", members: [{ name: "Chani", officer: false }, { name: "Stilgar", officer: true }] });
    expect(text).toBe("## 🛡️ Sand Walkers · 2\n⭐ Stilgar\nChani\n-# Guild roster 7");
    const many = Array.from({ length: 300 }, (_, index) => ({ name: `Member number ${index}`, officer: false }));
    expect(rosterMessage({ id: "7", name: "Big", members: many }).length).toBeLessThanOrEqual(2_000);
  });

  it("edits what changed, posts what is missing and removes what is gone", async () => {
    const message = (guildId: string) => ({ guildId, content: "old", edit: vi.fn(), remove: vi.fn() });
    const kept = message("1");
    const gone = message("9");
    const post = vi.fn();
    await syncRosters({ posted: () => Promise.resolve<PostedRoster[]>([kept, gone]), post }, [{ id: "1", name: "A", members: [] }, { id: "2", name: "B", members: [] }]);
    expect(kept.edit).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledOnce();
    expect(gone.remove).toHaveBeenCalledOnce();
    expect(kept.remove).not.toHaveBeenCalled();
  });

  it("fails as a whole when a roster cannot be read", async () => {
    const console = { call: (_method: "GET", route: string) => route === "/api/guilds" ? Promise.resolve({ rows: [{ guild_id: 1, guild_name: "A" }] }) : Promise.reject(new Error("down")) };
    await expect(readRosters(console)).rejects.toThrow("down");
  });
});
