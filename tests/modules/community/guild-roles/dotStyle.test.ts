import { describe, expect, it } from "vitest";

import { loadGuildRolesConfig } from "../../../../src/infrastructure/config/guildRoles.js";
import { plainGuildName, styledGuildRoleName } from "../../../../src/modules/community/guild-roles/guildRoleStyle.js";

describe("guild role names without an emoji setting", () => {
  it("keeps the dot and drops the shield", () => {
    expect(loadGuildRolesConfig({}).roleEmoji).toBe("");
    expect(styledGuildRoleName("House Keane", "")).toBe("・House Keane");
    expect(plainGuildName("・House Keane", "🛡️")).toBe("House Keane");
    expect(plainGuildName("🛡️・House Keane", "🛡️")).toBe("House Keane");
  });

  it("still follows an emoji or none that was set", () => {
    expect(loadGuildRolesConfig({ GUILD_ROLES_EMOJI: "⚔️" }).roleEmoji).toBe("⚔️");
    expect(loadGuildRolesConfig({ GUILD_ROLES_EMOJI: "none" }).roleEmoji).toBeNull();
  });
});
