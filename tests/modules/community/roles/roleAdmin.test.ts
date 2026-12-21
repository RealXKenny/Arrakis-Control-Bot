import { PermissionFlagsBits } from "discord.js";
import { afterEach, describe, expect, it } from "vitest";

import { describeCatalog, normalizeDescription, normalizeEmoji, refuseCapacity, refuseRole } from "../../../../src/modules/community/roles/roleAdmin.js";
import { MAX_GROUPS, MAX_ROLES_PER_GROUP } from "../../../../src/modules/community/roles/roleCatalog.js";

const guild = { id: "900000000000000000", ownerId: "800000000000000000" };
const actor = { id: "700000000000000000", roles: { highest: { position: 20 } } };
const originalModerator = process.env.MODERATOR_ROLE_ID;

afterEach(() => {
  if (originalModerator === undefined) delete process.env.MODERATOR_ROLE_ID;
  else process.env.MODERATOR_ROLE_ID = originalModerator;
});

function role(extra: Partial<{ id: string; managed: boolean; position: number; permissions: bigint }> = {}) {
  return { id: extra.id ?? "100000000000000001", name: "Game nights", managed: extra.managed ?? false, position: extra.position ?? 5, permissions: { bitfield: extra.permissions ?? 0n } };
}

describe("role panel administration", () => {
  it("only allows plain roles below both the bot and the person adding them", () => {
    process.env.MODERATOR_ROLE_ID = "100000000000000009";
    expect(refuseRole(role(), guild, actor, 30)).toBeNull();
    expect(refuseRole(role({ id: guild.id }), guild, actor, 30)).toMatch(/@everyone/);
    expect(refuseRole(role({ managed: true }), guild, actor, 30)).toMatch(/integration/);
    expect(refuseRole(role({ id: "100000000000000009" }), guild, actor, 30)).toMatch(/Staff roles/);
    expect(refuseRole(role({ permissions: PermissionFlagsBits.Administrator }), guild, actor, 30)).toMatch(/moderation or management/);
    expect(refuseRole(role({ permissions: PermissionFlagsBits.ManageRoles }), guild, actor, 30)).toMatch(/moderation or management/);
    expect(refuseRole(role({ position: 30 }), guild, actor, 30)).toMatch(/above my highest role/);
    expect(refuseRole(role({ position: 25 }), guild, actor, 30)).toMatch(/below your own highest role/);
    expect(refuseRole(role({ position: 25 }), guild, { ...actor, id: guild.ownerId }, 30)).toBeNull();
  });

  it("refuses roles the panel could not show", () => {
    const full = { key: "big", name: "Big", roles: Array.from({ length: MAX_ROLES_PER_GROUP }, (_, index) => ({ roleId: `r${index}`, label: "x", emoji: null, description: null, source: "custom" as const })) };
    expect(refuseCapacity({ groups: [full], unavailable: [] }, "big", "new")).toMatch(/already has 24 roles/);
    expect(refuseCapacity({ groups: [full], unavailable: [] }, "Big", "r3")).toBeNull();
    const groups = Array.from({ length: MAX_GROUPS }, (_, index) => ({ key: `g${index}`, name: `G${index}`, roles: [] }));
    expect(refuseCapacity({ groups, unavailable: [] }, "New group", "new")).toMatch(/already has 8 groups/);
  });

  it("accepts one emoji or a server emoji and nothing else", () => {
    expect(normalizeEmoji(null)).toBeNull();
    expect(normalizeEmoji(" ⚔️ ")).toBe("⚔️");
    expect(normalizeEmoji("👨‍👩‍👧")).toBe("👨‍👩‍👧");
    expect(normalizeEmoji("<:spice:123456789012345678>")).toBe("<:spice:123456789012345678>");
    expect(normalizeEmoji("spice")).toBeUndefined();
    expect(normalizeEmoji("@everyone")).toBeUndefined();
    expect(normalizeDescription("  Game   nights  ")).toBe("Game nights");
    expect(normalizeDescription("   ")).toBeNull();
  });

  it("lists groups and the roles left off with a reason", () => {
    const text = describeCatalog({
      groups: [{ key: "events", name: "Events", roles: [{ roleId: "1", label: "Game nights", emoji: "🎉", description: null, source: "custom" }] }],
      unavailable: [{ roleId: "2", category: "Events", reason: "too-high" }],
    });
    expect(text).toBe("## Role panel\n### Events\n- 🎉 <@&1>\n### Not shown\n- <@&2> (Events): above my highest role");
  });
});
