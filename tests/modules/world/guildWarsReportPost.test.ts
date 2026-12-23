import { describe, expect, it } from "vitest";

import { buildGuildWarsReportPost } from "../../../src/modules/world/guildWarsReportPosts.js";

describe("weekly guild wars report (#119)", () => {
  it("lists winners and rivalries, escaping guild names and mentions", () => {
    const post = buildGuildWarsReportPost({
      id: "2026-12-14",
      winners: [{ place: 1, guild: "@everyone *House*", kills: 12, deaths: 4 }],
      rivalries: [{ guilds: ["Atreides", "Harkonnen"], kills: [5, 3] }],
    }, "https://dashboard.example.com/pvp?tab=guilds");
    expect(post).toContain("12 kills, 4 deaths");
    expect(post).toContain("Atreides 5 : 3 Harkonnen");
    expect(post).not.toContain(" @everyone");
    expect(post).toContain("\\*House\\*");
  });
});
