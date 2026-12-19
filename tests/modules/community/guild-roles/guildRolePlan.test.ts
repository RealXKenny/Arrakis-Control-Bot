import { describe, expect, it } from "vitest";

import { guildRoleName, planGuildRoles, type GameGuild, type GuildRolePlanInput, type MemberLink, type PlanMember } from "../../../../src/modules/community/guild-roles/guildRolePlan.js";

const guild = (id: string, name: string, ...players: string[]): GameGuild => ({ id, name, playerIds: new Set(players) });
const linked = (...ids: string[]): MemberLink => ({ state: "linked", playerIds: ids });
const member = (userId: string, link: MemberLink, ...roleIds: string[]): PlanMember => ({ userId, link, roleIds: new Set(roleIds) });
const input = (overrides: Partial<GuildRolePlanInput>): GuildRolePlanInput => ({
  enabled: true, minMembers: 2, guilds: [], members: [], managed: [], existingRoleIds: new Set(), ...overrides,
});

describe("guild role plan (#70)", () => {
  it("creates a role only for big enough guilds with a linked Discord member, and gives it", () => {
    const plan = planGuildRoles(input({
      guilds: [guild("1", "Sand Walkers", "p1", "p2"), guild("2", "Solo", "p3"), guild("3", "Nobody here", "p8", "p9")],
      members: [member("a", linked("p1")), member("b", linked("p3")), member("c", { state: "unlinked" })],
    }));
    expect(plan.create).toEqual([{ gameGuildId: "1", name: "Sand Walkers" }]);
    expect(plan.members).toEqual([{ userId: "a", addGuildId: "1", removeRoleIds: [] }]);
    expect(plan.remove).toEqual([]);
  });

  it("moves a member who changed guild and takes the role from members who left or unlinked", () => {
    const managed = [{ gameGuildId: "1", roleId: "r1", name: "One" }, { gameGuildId: "2", roleId: "r2", name: "Two" }];
    const plan = planGuildRoles(input({
      guilds: [guild("1", "One", "p1", "p5"), guild("2", "Two", "p2", "p6")],
      managed,
      existingRoleIds: new Set(["r1", "r2"]),
      members: [member("a", linked("p2"), "r1"), member("b", { state: "unlinked" }, "r2"), member("c", linked("p5"), "r1"), member("d", linked("p6"), "r2")],
    }));
    expect(plan.members).toEqual([
      { userId: "a", addGuildId: "2", removeRoleIds: ["r1"] },
      { userId: "b", addGuildId: null, removeRoleIds: ["r2"] },
    ]);
    expect(plan.create).toEqual([]);
  });

  it("never touches members whose link is unknown, and keeps the roles they hold", () => {
    const managed = [{ gameGuildId: "1", roleId: "r1", name: "One" }];
    const plan = planGuildRoles(input({
      guilds: [guild("1", "One", "p1", "p2")],
      managed,
      existingRoleIds: new Set(["r1"]),
      members: [member("a", { state: "unknown" }, "r1")],
    }));
    expect(plan).toEqual({ create: [], rename: [], remove: [], forget: [], members: [] });
  });

  it("deletes roles of guilds that shrank below the minimum or disappeared, renames renamed ones", () => {
    const managed = [{ gameGuildId: "1", roleId: "r1", name: "Old name" }, { gameGuildId: "2", roleId: "r2", name: "Small" }, { gameGuildId: "9", roleId: "r9", name: "Gone" }];
    const plan = planGuildRoles(input({
      guilds: [guild("1", "New name", "p1", "p2"), guild("2", "Small", "p3")],
      managed,
      existingRoleIds: new Set(["r1", "r2", "r9"]),
      members: [member("a", linked("p1"), "r1"), member("b", linked("p3"), "r2")],
    }));
    expect(plan.rename).toEqual([{ gameGuildId: "1", roleId: "r1", name: "New name" }]);
    expect(plan.remove.map((role) => role.roleId)).toEqual(["r2", "r9"]);
    // Deleting the role takes it off members; no separate removal is planned.
    expect(plan.members).toEqual([]);
  });

  it("forgets recorded roles deleted in Discord so they are made again", () => {
    const plan = planGuildRoles(input({
      guilds: [guild("1", "One", "p1", "p2")],
      managed: [{ gameGuildId: "1", roleId: "gone", name: "One" }],
      members: [member("a", linked("p1"))],
    }));
    expect(plan.forget).toEqual([{ gameGuildId: "1", roleId: "gone", name: "One" }]);
    expect(plan.create).toEqual([{ gameGuildId: "1", name: "One" }]);
  });

  it("deletes every live role when turned off and ignores staff roles", () => {
    const plan = planGuildRoles(input({
      enabled: false,
      managed: [{ gameGuildId: "1", roleId: "r1", name: "One" }],
      existingRoleIds: new Set(["r1"]),
      members: [member("a", linked("p1"), "r1", "staff")],
    }));
    expect(plan.remove).toEqual([{ gameGuildId: "1", roleId: "r1", name: "One" }]);
    expect(plan.members).toEqual([]);
  });

  it("styles new names with the emoji and renames roles made before styling", () => {
    const plan = planGuildRoles(input({
      emoji: "🛡️",
      guilds: [guild("1", "Sand Walkers", "p1", "p2"), guild("2", "Atreides", "p3", "p4")],
      managed: [{ gameGuildId: "1", roleId: "r1", name: "Sand Walkers" }],
      existingRoleIds: new Set(["r1"]),
      members: [member("a", linked("p1"), "r1"), member("b", linked("p3"))],
    }));
    expect(plan.create).toEqual([{ gameGuildId: "2", name: "🛡️・Atreides" }]);
    expect(plan.rename).toEqual([{ gameGuildId: "1", roleId: "r1", name: "🛡️・Sand Walkers" }]);
  });

  it("cleans names from the game into a Discord role name", () => {
    expect(guildRoleName("  Sand\nWalkers  ")).toBe("Sand Walkers");
    expect(guildRoleName("   ")).toBe("Guild");
    expect(guildRoleName("x".repeat(150))).toHaveLength(100);
    expect(guildRoleName("Sand Walkers", "🛡️")).toBe("🛡️・Sand Walkers");
  });
});
