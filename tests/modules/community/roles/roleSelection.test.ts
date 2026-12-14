import { describe, expect, it } from "vitest";

import { describeMemberRoles, planRoleChange, summarizeChange } from "../../../../src/modules/community/roles/roleSelection.js";

describe("role selection", () => {
  it("changes only the roles of the group that was used", () => {
    const held = new Set(["pvp", "builder", "atreides", "unrelated"]);
    const playstyle = new Set(["pvp", "pve", "builder"]);
    expect(planRoleChange(held, playstyle, ["pve", "builder", "atreides", "forged"])).toEqual({ add: ["pve"], remove: ["pvp"] });
    expect(planRoleChange(held, playstyle, [])).toEqual({ add: [], remove: ["pvp", "builder"] });
  });

  it("summarizes changes without pinging anyone", () => {
    expect(summarizeChange({ add: [], remove: [] })).toBe("Nothing changed; you already had those roles.");
    expect(summarizeChange({ add: ["1"], remove: ["2", "3"] })).toBe("Your roles were updated. Added: <@&1>. Removed: <@&2>, <@&3>.");
  });

  it("lists the member's panel roles by group", () => {
    const member = { roles: { cache: new Map([["1", {}], ["3", {}]]) } } as never;
    const groups = [
      { key: "a", name: "Playstyle", roles: [{ roleId: "1", label: "PvP", emoji: null, description: null, source: "env" as const }, { roleId: "2", label: "PvE", emoji: null, description: null, source: "env" as const }] },
      { key: "b", name: "Events", roles: [{ roleId: "3", label: "Game nights", emoji: null, description: null, source: "custom" as const }] },
    ];
    expect(describeMemberRoles(groups, member)).toBe("## Your roles\n**Playstyle:** <@&1>\n**Events:** <@&3>");
    expect(describeMemberRoles([], member)).toContain("don't have any roles");
  });
});
