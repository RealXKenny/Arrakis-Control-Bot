import { PermissionFlagsBits } from "discord.js";
import { describe, expect, it } from "vitest";

import { MAX_GROUPS, MAX_ROLES_PER_GROUP, catalogRenderKey, categoryKey, mergeSelfRoles, normalizeCategory, resolveCatalog, type CatalogContext, type RoleSnapshot } from "../../../../src/modules/community/roles/roleCatalog.js";
import type { SelfRoleEntry } from "../../../../src/modules/community/roles/selfAssignableRoles.js";

const GUILD = "900000000000000000";

function entry(roleId: string, category: string, source: SelfRoleEntry["source"] = "custom"): SelfRoleEntry {
  return { roleId, category, emoji: null, description: null, source };
}

function context(roles: RoleSnapshot[], overrides: Partial<CatalogContext> = {}): CatalogContext {
  const byId = new Map(roles.map((role) => [role.id, role]));
  return { guildId: GUILD, role: (id) => byId.get(id), botHighestPosition: 50, botCanManageRoles: true, protectedRoleIds: new Set(), ...overrides };
}

function role(id: string, name: string, extra: Partial<RoleSnapshot> = {}): RoleSnapshot {
  return { id, name, managed: false, position: 5, permissions: 0n, ...extra };
}

describe("role catalog", () => {
  it("lets a stored row change or hide a built-in role and appends added roles in order", () => {
    const defaults = [entry("1", "Playstyle", "env"), entry("2", "Factions", "env")];
    const merged = mergeSelfRoles(defaults, [
      { roleId: "4", category: "Events", emoji: null, description: null, position: 2, hidden: false },
      { roleId: "3", category: "Events", emoji: "🎉", description: "Game nights", position: 1, hidden: false },
      { roleId: "1", category: "Playstyle", emoji: null, description: null, position: 3, hidden: true },
      { roleId: "2", category: "Houses", emoji: "🦅", description: null, position: 4, hidden: false },
    ]);
    expect(merged.map((item) => [item.roleId, item.category, item.source])).toEqual([["2", "Houses", "env"], ["3", "Events", "custom"], ["4", "Events", "custom"]]);
    expect(merged[0].emoji).toBe("🦅");
  });

  it("uses live role names, puts built-in groups first and leaves out roles members cannot be given", () => {
    const entries = [entry("10", "Events"), entry("11", "Playstyle"), entry("12", "Playstyle"), entry("13", "Events"), entry("14", "Events"), entry("15", "Events"), entry("16", "Events"), entry(GUILD, "Events")];
    const catalog = resolveCatalog(entries, context([
      role("10", "Game nights"), role("11", "PvP"), role("12", "Bot role", { managed: true }),
      role("13", "Too high", { position: 50 }), role("14", "Mods", { permissions: PermissionFlagsBits.BanMembers }), role("16", "Staff"),
    ], { protectedRoleIds: new Set(["16"]) }));
    expect(catalog.groups.map((group) => [group.name, group.roles.map((item) => item.label)])).toEqual([["Playstyle", ["PvP"]], ["Events", ["Game nights"]]]);
    expect(catalog.unavailable.map((item) => [item.roleId, item.reason])).toEqual([["12", "managed"], ["13", "too-high"], ["14", "elevated"], ["15", "missing"], ["16", "staff"], [GUILD, "everyone"]]);
  });

  it("offers nothing when the bot lacks Manage Roles", () => {
    const catalog = resolveCatalog([entry("10", "Events")], context([role("10", "Game nights")], { botCanManageRoles: false }));
    expect(catalog.groups).toEqual([]);
    expect(catalog.unavailable).toEqual([{ roleId: "10", category: "Events", reason: "no-permission" }]);
  });

  it("caps roles per group and the number of groups", () => {
    const many = Array.from({ length: MAX_ROLES_PER_GROUP + 1 }, (_, index) => entry(`r${index}`, "Big"));
    const groups = Array.from({ length: MAX_GROUPS + 1 }, (_, index) => entry(`g${index}`, `Group ${index}`));
    const all = [...many, ...groups];
    const catalog = resolveCatalog(all, context(all.map((item) => role(item.roleId, item.roleId))));
    expect(catalog.groups).toHaveLength(MAX_GROUPS);
    expect(catalog.groups[0].roles).toHaveLength(MAX_ROLES_PER_GROUP);
    expect(catalog.unavailable.filter((item) => item.reason === "overflow").map((item) => item.roleId)).toEqual([`r${MAX_ROLES_PER_GROUP}`, "g7", "g8"]);
  });

  it("changes the render key only when something shown changes", () => {
    const entries = [entry("10", "Events")];
    const first = catalogRenderKey(resolveCatalog(entries, context([role("10", "Game nights")])).groups);
    expect(catalogRenderKey(resolveCatalog(entries, context([role("10", "Game nights", { position: 7 })])).groups)).toBe(first);
    expect(catalogRenderKey(resolveCatalog(entries, context([role("10", "Movie nights")])).groups)).not.toBe(first);
  });

  it("normalizes group names and keys", () => {
    expect(normalizeCategory("  Game   nights ")).toBe("Game nights");
    expect(normalizeCategory("   ")).toBeNull();
    expect(normalizeCategory("x".repeat(41))).toBeNull();
    expect(categoryKey("Game Nights!")).toBe("game-nights");
    expect(categoryKey("🎉")).toBe("roles");
  });
});
