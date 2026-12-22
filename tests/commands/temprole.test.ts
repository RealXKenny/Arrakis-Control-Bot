import { describe, expect, it, vi } from "vitest";

import { expireTempRoles } from "../../src/modules/community/temp-roles/expireTempRoles.js";

describe("temporary roles", () => {
  it("takes back due roles, forgets members who left, and retries other failures", async () => {
    const remove = vi.fn((roleId: string) => (roleId === "stuck" ? Promise.reject(new Error("missing permissions")) : Promise.resolve()));
    const fetch = vi.fn((userId: string) => (userId === "left" ? Promise.reject(Object.assign(new Error("gone"), { code: 10007 })) : Promise.resolve({ roles: { remove } })));
    const client = { guilds: { cache: new Map([["g", { members: { fetch } }]]) } };
    const entry = (userId: string, roleId: string) => ({ guildId: "g", userId, roleId, expiresAt: new Date(0) });
    const storage = { due: vi.fn(() => Promise.resolve([entry("a", "r"), entry("left", "r"), entry("b", "stuck")])), remove: vi.fn(() => Promise.resolve(true)) };
    const warn = vi.fn();
    await expect(expireTempRoles(client as never, storage as never, warn)).resolves.toBe(2);
    expect(storage.remove.mock.calls).toEqual([["g", "a", "r"], ["g", "left", "r"]]);
    expect(warn).toHaveBeenCalledOnce();
  });
});
