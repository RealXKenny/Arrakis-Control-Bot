import { describe, expect, it } from "vitest";

import { lockedRoles } from "../../../../src/modules/community/roles/roleRequirements.js";

const role = (roleId: string, minLevel?: number) => ({ roleId, label: roleId, emoji: null, description: null, source: "custom" as const, ...(minLevel ? { minLevel } : {}) });

describe("role level requirements (#198)", () => {
  it("locks only newly picked roles above the member's level", () => {
    const roles = [role("open"), role("five", 5), role("ten", 10), role("kept", 20)];
    const selected = new Set(["open", "five", "ten", "kept"]);
    expect(lockedRoles(roles, selected, new Set(["kept"]), 5).map((locked) => locked.roleId)).toEqual(["ten"]);
  });
});
