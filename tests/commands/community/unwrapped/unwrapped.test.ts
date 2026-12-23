import { describe, expect, it } from "vitest";

import { summary } from "../../../../src/commands/community/unwrapped/unwrapped.js";

describe("/unwrapped", () => {
  it("shows what was recorded and says so when nothing was", () => {
    const base = { status: "ok" as const, year: 2026, character: "Paul", dungeons: null, solaris: null, levelFrom: null, levelTo: null, url: "https://d.example/unwrapped" };
    expect(summary(base)).toContain("isn't enough recorded");
    expect(summary({ ...base, solaris: { rank: 3, of: 40, balance: "1,200" } })).toContain("Rank **3** of **40**");
  });
});
