import { describe, expect, it } from "vitest";

import { compareGuildNames, guildRoleColors, planOrder, plainGuildName, styledGuildRoleName, type OrderSlot } from "../../../../src/modules/community/guild-roles/guildRoleStyle.js";

/** Roles top first with Discord-like positions counting down. */
const roles = (...ids: string[]): OrderSlot[] => ids.map((id, index) => ({ id, position: ids.length - index }));
const apply = (current: OrderSlot[], updates: OrderSlot[]) => {
  const next = new Map(current.map((slot) => [slot.id, slot.position]));
  for (const update of updates) next.set(update.id, update.position);
  return [...next].sort((a, b) => b[1] - a[1]).map(([id]) => id);
};

describe("guild role style", () => {
  it("names roles like the server's other roles and reads the guild name back", () => {
    expect(styledGuildRoleName("  Sand\nWalkers ", "🛡️")).toBe("🛡️・Sand Walkers");
    expect(styledGuildRoleName("Sand Walkers", null)).toBe("Sand Walkers");
    expect(styledGuildRoleName("   ", "🛡️")).toBe("🛡️・Guild");
    const long = styledGuildRoleName("é".repeat(150), "🛡️");
    expect([...long]).toHaveLength(100);
    expect(long.endsWith("é")).toBe(true);
    expect(plainGuildName("🛡️・Sand Walkers", "🛡️")).toBe("Sand Walkers");
    expect(plainGuildName("Sand Walkers", "🛡️")).toBe("Sand Walkers");
    expect(plainGuildName("🛡️・A・B", "🛡️")).toBe("A・B");
  });

  it("gives each guild a stable gradient of its own, solid without the gradient feature", () => {
    const sand = guildRoleColors("Sand Walkers", true);
    expect(guildRoleColors("Sand Walkers", true)).toEqual(sand);
    expect(guildRoleColors(" sand  walkers ", true)).toEqual(sand);
    expect(guildRoleColors("Sand Walkers", false)).toEqual({ primaryColor: sand.primaryColor, secondaryColor: null });
    expect(sand.secondaryColor).not.toBe(sand.primaryColor);
    const names = ["Sand Walkers", "Atreides Vanguard", "House Moritani", "Fremen Raiders", "Spice Lords", "Desert Hawks", "Guild 2", "Guild 3"];
    const gradients = new Set(names.map((name) => JSON.stringify(guildRoleColors(name, true))));
    expect(gradients.size).toBe(names.length);
    for (const name of names) {
      const { primaryColor, secondaryColor } = guildRoleColors(name, true);
      for (const color of [primaryColor, secondaryColor!]) {
        expect(color).toBeGreaterThan(0);
        expect(color).toBeLessThanOrEqual(0xffffff);
        // Never near black or white, so names stay readable on dark and light themes.
        const [r, g, b] = [color >> 16, (color >> 8) & 255, color & 255];
        expect(Math.max(r, g, b)).toBeGreaterThan(90);
        expect(Math.min(r, g, b)).toBeLessThan(200);
      }
    }
  });

  it("sorts A–Z ignoring case and accents, numbers naturally", () => {
    const sorted = ["sand", "Éclair", "Guild 10", "atreides", "Guild 2"].map((name) => ({ name, id: name })).sort(compareGuildNames).map((entry) => entry.name);
    expect(sorted).toEqual(["atreides", "Éclair", "Guild 2", "Guild 10", "sand"]);
  });

  it("puts the managed roles A–Z directly under the divider, moving only the run that changes", () => {
    const current = roles("owner", "bot", "div", "pvp", "zeta", "alpha", "builder");
    const managed = new Map([["zeta", "Zeta"], ["alpha", "Alpha"]]);
    const updates = planOrder(current, managed, "div");
    expect(apply(current, updates)).toEqual(["owner", "bot", "div", "alpha", "zeta", "pvp", "builder"]);
    expect(updates.map((slot) => slot.id)).toEqual(["alpha", "zeta", "pvp"]);
    expect(planOrder(roles("div", "alpha", "zeta", "pvp"), managed, "div")).toEqual([]);
  });

  it("without a divider sorts within the places the roles already hold", () => {
    const current = roles("staff", "zeta", "pvp", "alpha");
    const updates = planOrder(current, new Map([["zeta", "Zeta"], ["alpha", "Alpha"]]), null);
    expect(apply(current, updates)).toEqual(["staff", "alpha", "pvp", "zeta"]);
    expect(planOrder(current, new Map([["zeta", "Zeta"], ["alpha", "Alpha"]]), "missing")).toEqual(updates);
  });

  it("works for channels, whose positions count up", () => {
    const current: OrderSlot[] = [{ id: "info", position: 0 }, { id: "zeta", position: 1 }, { id: "alpha", position: 2 }];
    expect(planOrder(current, new Map([["zeta", "Zeta"], ["alpha", "Alpha"]]), null)).toEqual([{ id: "alpha", position: 1 }, { id: "zeta", position: 2 }]);
  });
});
