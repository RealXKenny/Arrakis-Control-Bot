import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_ROLES_VALUE, getConfiguredRoleIds, getConfiguredRoleOptions, getDefaultRoleEntries, selectedRoleIds } from "../../../../src/modules/community/roles/selfAssignableRoles.js";
import { buildRolePanel } from "../../../../src/modules/community/roles/rolePanel.js";
import { MAX_GROUPS, MAX_TOTAL_ROLES, type RoleGroup } from "../../../../src/modules/community/roles/roleCatalog.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

const keys = ["ROLE_PVP_ID", "ROLE_PVE_ID", "ROLE_BUILDER_ID", "ROLE_CRAFTER_ID", "ROLE_TRADER_ID", "ROLE_EXPLORER_ID", "ROLE_ENDGAME_ID", "ROLE_ATREIDES_ID", "ROLE_HARKONNEN_ID", "ROLE_FREMEN_ID", "ROLE_NEUTRAL_ID", "ROLE_ANNOUNCEMENTS_ID", "ROLE_EVENTS_ID", "ROLE_PVP_ALERTS_ID", "ROLE_MARKET_ALERTS_ID", "ROLE_LFG_ALERTS_ID"];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

function group(key: string, count: number, offset = 0): RoleGroup {
  return {
    key,
    name: key[0].toUpperCase() + key.slice(1),
    roles: Array.from({ length: count }, (_, index) => ({ roleId: String(100000000000000000n + BigInt(offset + index)), label: `Role ${offset + index} with a long enough name`, emoji: "⚔️", description: "A description that is long enough to count against the text limit.", source: "custom" as const })),
  };
}

describe("self-assignable role configuration", () => {
  it("omits missing and placeholder ids while preserving labels", () => {
    for (const key of keys) delete process.env[key];
    process.env.ROLE_PVP_ID = "pvp-role";
    process.env.ROLE_PVE_ID = "replace_with_pve_role_id";
    expect(getConfiguredRoleOptions()).toEqual([expect.objectContaining({ label: expect.stringContaining("PvP"), value: "pvp-role" })]);
    expect([...getConfiguredRoleIds()]).toEqual(["pvp-role"]);
  });

  it("normalizes configured role IDs and removes duplicate menu values", () => {
    for (const key of keys) delete process.env[key];
    process.env.ROLE_PVP_ID = " 111111111111111111 ";
    process.env.ROLE_PVE_ID = "111111111111111111";
    expect(getConfiguredRoleOptions()).toEqual([expect.objectContaining({ value: "111111111111111111" })]);
  });

  it("gives every built-in role its group, emoji and description", () => {
    for (const key of keys) delete process.env[key];
    process.env.ROLE_PVP_ID = "111111111111111111";
    process.env.ROLE_FREMEN_ID = "222222222222222222";
    process.env.ROLE_EVENTS_ID = "333333333333333333";
    expect(getDefaultRoleEntries()).toEqual([
      { roleId: "111111111111111111", category: "Playstyle", emoji: "⚔️", description: "Find warriors and join the fight.", source: "env" },
      { roleId: "222222222222222222", category: "Factions", emoji: "🌵", description: "Adapt to the desert. Become part of Arrakis.", source: "env" },
      { roleId: "333333333333333333", category: "Notifications", emoji: "🎉", description: "Community events and activities.", source: "env" },
    ]);
  });

  it("builds one menu per group with a None option, plus My roles and Clear all", () => {
    const panel = buildRolePanel([group("playstyle", 2), group("factions", 1, 10)]).toJSON();
    const rows = panel.components.filter((component) => component.type === 1);
    const menus = rows.flatMap((row) => row.type === 1 ? row.components : []).filter((component) => component.type === 3);
    expect(menus.map((menu) => menu.custom_id)).toEqual(["self-assignable-roles:playstyle", "self-assignable-roles:factions"]);
    const first = menus[0];
    if (first.type !== 3) throw new Error("Expected a string select menu.");
    expect([first.min_values, first.max_values]).toEqual([1, 3]);
    expect(first.options.map((option) => option.value)).toEqual(["100000000000000000", "100000000000000001", CLEAR_ROLES_VALUE]);
    expect(first.options[0].emoji?.name).toBe("⚔️");
    expect(first.options[2].label).toBe("No playstyle roles");
    const buttons = rows.flatMap((row) => row.type === 1 ? row.components : []).filter((component) => component.type === 2);
    expect(buttons.map((button) => "custom_id" in button ? button.custom_id : null)).toEqual(["self-roles:mine", "self-roles:clear"]);
  });

  it("stays within Discord's component and text limits at the largest catalog it shows", () => {
    // The catalog never shows more than MAX_TOTAL_ROLES roles; labels are 100 characters, the most Discord allows.
    const perGroup = Math.floor(MAX_TOTAL_ROLES / MAX_GROUPS);
    const groups = Array.from({ length: MAX_GROUPS }, (_, index) => group(`a-very-long-group-name-for-testing-${index}`.slice(0, 40), perGroup + (index < MAX_TOTAL_ROLES % MAX_GROUPS ? 1 : 0), index * 100))
      .map((item) => ({ ...item, roles: item.roles.map((role) => ({ ...role, label: role.label.padEnd(100, "x") })) }));
    const panel = buildRolePanel(groups).toJSON();
    expect(JSON.stringify(panel)).not.toContain("A description that is long enough");
    // The persistent panel adds a Translate button row (2 components) on top.
    expect(countComponents([panel]) + 2).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    expect(countDisplayableText([panel])).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
  });

  it("refuses to build an empty panel", () => {
    expect(() => buildRolePanel([])).toThrow(/No self-assignable roles/);
  });

  it("clears all roles when the clear option is selected, even alongside another option", () => {
    const allowed = new Set(["111111111111111111", "222222222222222222"]);
    expect(selectedRoleIds(["111111111111111111", CLEAR_ROLES_VALUE], allowed)).toEqual([]);
    expect(selectedRoleIds(["222222222222222222", "not-configured"], allowed)).toEqual(["222222222222222222"]);
  });
});
