import { describe, expect, it, vi } from "vitest";

import { StaffRolesUnsupportedError } from "../../../src/infrastructure/http/dashboard/DashboardStaffRolesClient.js";
import { checkStaffRoleMapping, compareStaffRoles } from "../../../src/modules/system/staffRoleMapping.js";

const env = {
  OWNER_ROLE_ID: "300000000000000001",
  HEAD_ADMINISTRATOR_ROLE_ID: "300000000000000002",
  ADMINISTRATOR_ROLE_ID: "300000000000000003",
  SENIOR_MODERATOR_ROLE_ID: "300000000000000004",
  MODERATOR_ROLE_ID: "300000000000000005",
  TRIAL_STAFF_ROLE_ID: "300000000000000006",
};
const mapped = {
  owner: ["300000000000000001"],
  administrator: ["300000000000000002", "300000000000000003"],
  moderator: ["300000000000000004", "300000000000000005"],
};

function logs() {
  return { warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
}

describe("staff role mapping", () => {
  it("finds nothing when every tier is mapped as the guide says, trial staff included or not", () => {
    expect(compareStaffRoles(env, mapped)).toEqual([]);
    expect(compareStaffRoles(env, { ...mapped, moderator: [...mapped.moderator, env.TRIAL_STAFF_ROLE_ID] })).toEqual([]);
  });

  it("reports unmapped tiers and tiers in a different list", () => {
    const findings = compareStaffRoles(env, { owner: [], administrator: ["300000000000000002", "300000000000000004"], moderator: ["300000000000000005"] });
    expect(findings).toEqual([
      { key: "OWNER_ROLE_ID", label: "Owner", expected: "owner", actual: null },
      { key: "ADMINISTRATOR_ROLE_ID", label: "Administrator", expected: "administrator", actual: null },
      { key: "SENIOR_MODERATOR_ROLE_ID", label: "Senior moderator", expected: "moderator", actual: "administrator" },
    ]);
  });

  it("uses the highest dashboard tier a role is listed in", () => {
    const findings = compareStaffRoles(env, { ...mapped, owner: [...mapped.owner, env.MODERATOR_ROLE_ID] });
    expect(findings).toEqual([{ key: "MODERATOR_ROLE_ID", label: "Moderator", expected: "moderator", actual: "owner" }]);
  });

  it("skips unset and placeholder role IDs", () => {
    expect(compareStaffRoles({ OWNER_ROLE_ID: "replace_with_owner_role_id" }, { owner: [], administrator: [], moderator: [] })).toEqual([]);
  });

  it("warns once for unmapped tiers and informs about different ones", async () => {
    const log = logs();
    await checkStaffRoleMapping({ ...log, env, load: () => Promise.resolve({ ...mapped, owner: [], administrator: ["300000000000000002", "300000000000000003", "300000000000000004"] }) });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toContain("OWNER_ROLE_ID (Owner) gives no dashboard access; add it to OWNER_DISCORD_ROLE_IDS");
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("SENIOR_MODERATOR_ROLE_ID (Senior moderator) is in the dashboard's ADMINISTRATOR_DISCORD_ROLE_IDS"));
  });

  it("stays quiet at debug level when the dashboard is older or unreachable", async () => {
    for (const error of [new StaffRolesUnsupportedError(), new Error("HTTP 503")]) {
      const log = logs();
      expect(await checkStaffRoleMapping({ ...log, env, load: () => Promise.reject(error) })).toBeNull();
      expect(log.warn).not.toHaveBeenCalled();
      expect(log.debug).toHaveBeenCalledTimes(1);
    }
  });
});
