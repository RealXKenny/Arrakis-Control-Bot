import { describe, expect, it } from "vitest";

import { isOwnTimeout, planSlowmode, restoreAction } from "../../../../src/modules/moderation/raid/raidPolicy.js";

describe("raid mode rules (#79)", () => {
  it("raises slowmode only where it is lower, never lowers it and reports channels the bot can't edit", () => {
    const plan = planSlowmode([
      { id: "a", takesSlowmode: true, slowmode: 0, manageable: true },
      { id: "b", takesSlowmode: true, slowmode: 60, manageable: true },
      { id: "c", takesSlowmode: true, slowmode: 5, manageable: false },
      { id: "voice", takesSlowmode: false, slowmode: 0, manageable: true },
    ], 30);
    expect(plan).toEqual({ change: [{ channelId: "a", previousSeconds: 0, appliedSeconds: 30 }], alreadySlow: ["b"], notManageable: ["c"] });
  });

  it("puts back only raid mode's own slowmode and keeps what staff set during the raid", () => {
    const channel = { channelId: "a", previousSeconds: 5, appliedSeconds: 30 };
    expect(restoreAction(30, channel)).toBe("restore");
    expect(restoreAction(5, channel)).toBe("already");
    expect(restoreAction(120, channel)).toBe("changed");
  });

  it("recognises its own timeout within Discord's one-second precision", () => {
    const until = new Date(1_000_000);
    expect(isOwnTimeout(1_000_400, until)).toBe(true);
    expect(isOwnTimeout(1_100_000, until)).toBe(false);
    expect(isOwnTimeout(null, until)).toBe(false);
    expect(isOwnTimeout(1_000_000, null)).toBe(false);
  });
});
