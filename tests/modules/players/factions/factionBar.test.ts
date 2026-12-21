import { describe, expect, it } from "vitest";

import { parseFactionSplit } from "../../../../src/infrastructure/http/dashboard/DashboardFactionsClient.js";
import { factionBar, factionBody, factionPercents } from "../../../../src/modules/players/factions/factionBar.js";

describe("faction bar", () => {
  it("puts Atreides left, neutral in the middle and Harkonnen right", () => {
    expect(factionBar({ atreides: 10, unaligned: 5, harkonnen: 5 })).toBe("🟩".repeat(10) + "⬜".repeat(5) + "🟥".repeat(5));
  });

  it("always fills 20 squares and 100 percent", () => {
    const bar = factionBar({ atreides: 1, unaligned: 1, harkonnen: 1 });
    expect([...bar]).toHaveLength(20);
    expect(factionPercents({ atreides: 1, unaligned: 1, harkonnen: 1 }).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("shows an empty bar with no characters", () => {
    expect(factionBar({ atreides: 0, unaligned: 0, harkonnen: 0 })).toBe("⬛".repeat(20));
  });

  it("writes the counts and the unread characters", () => {
    const body = factionBody({ atreides: 3, unaligned: 1, harkonnen: 0, unknown: 2, truncated: false, fetchedAt: 1_765_000_000_000 });
    expect(body).toContain("🟢 Atreides: **3** (75%)");
    expect(body).toContain("⚪ Neutral: **1** (25%)");
    expect(body).toContain("🔴 Harkonnen: **0** (0%)");
    expect(body).toContain("-# 4 characters, counted by faction reputation · updated <t:1765000000:R>");
    expect(body).toContain("-# 2 characters could not be read.");
  });
});

describe("parseFactionSplit", () => {
  it("reads the dashboard feed", () => {
    expect(parseFactionSplit({ ok: true, apiVersion: "1", fetchedAt: "2026-12-06T20:00:00.000Z", atreides: 1, harkonnen: 2, unaligned: 3, unknown: 0, truncated: false })).toEqual({
      atreides: 1, harkonnen: 2, unaligned: 3, unknown: 0, truncated: false, fetchedAt: Date.parse("2026-12-06T20:00:00.000Z"),
    });
  });

  it("rejects anything else", () => {
    expect(() => parseFactionSplit({ ok: true, apiVersion: "1", atreides: -1, harkonnen: 0, unaligned: 0, unknown: 0 })).toThrow();
    expect(() => parseFactionSplit({ ok: false })).toThrow();
  });
});
