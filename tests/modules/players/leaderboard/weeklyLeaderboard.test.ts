import { describe, expect, it } from "vitest";

import { parseWeeklyFeed } from "../../../../src/infrastructure/http/dashboard/DashboardWeeklyClient";
import { formatWeeklySection } from "../../../../src/modules/players/leaderboard/weeklyLeaderboard";
import { createLeaderboardCard } from "../../../../src/modules/players/leaderboard/solariLeaderboardBrowser";
import { createLeaderboardSession } from "../../../../src/modules/players/leaderboard/solariLeaderboardSessions";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits";

const feed = {
  ok: true,
  apiVersion: "1",
  solaris: {
    week: { id: "2026-11-30", startsAt: 0, endsAt: 1_765_152_000_000, standings: [{ rank: 1, name: "Hell spawn", gain: "5397" }, { rank: 2, name: "Zorg", gain: "2876" }] },
    prizes: ["500000", "250000"],
    last: { id: "2026-11-23", winners: [{ place: 1, name: "Vox", gain: "447216", prize: "500000", payment: "paid" }, { place: 2, name: "Badgergirl", gain: "1624", prize: "250000", payment: "waiting" }] },
  },
  dungeons: {
    week: { id: "2026-11-30", endsAt: 1_765_152_000_000, standings: [{ rank: 1, name: "*Chani*", runs: 7 }] },
    prizes: [],
    last: null,
  },
};

describe("weekly leaderboards", () => {
  it("parses the dashboard feed and drops malformed boards", () => {
    const snapshot = parseWeeklyFeed(feed, 5);
    expect(snapshot.solaris?.last?.winners[1]).toMatchObject({ rank: 2, name: "Badgergirl", prize: "250000", payment: "waiting" });
    expect(snapshot.dungeons?.standings).toEqual([{ rank: 1, name: "*Chani*", runs: 7 }]);
    expect(parseWeeklyFeed({ ...feed, dungeons: { week: { id: "bad" } } }).dungeons).toBeNull();
    expect(() => parseWeeklyFeed({ ok: true, apiVersion: "2" })).toThrow();
  });

  it("shows this week's leaders and last week's prizes with their payment status", () => {
    const snapshot = parseWeeklyFeed(feed);
    const solaris = formatWeeklySection(snapshot.solaris, "solaris")!;
    expect(solaris).toContain("🥇 Hell spawn — **+5,397** · prize 500,000 Solaris");
    expect(solaris).toContain("🥈 Badgergirl — +1,624 · won **250,000** Solaris (pays when they log out)");
    expect(solaris).toContain("(paid)");
    const dungeons = formatWeeklySection(snapshot.dungeons, "dungeons")!;
    expect(dungeons).toContain(String.raw`🥇 \*Chani\* — **7 runs**`);
    expect(dungeons).toContain("no prizes set");
    expect(formatWeeklySection(null, "dungeons")).toBeNull();
  });

  it("keeps the card within Discord limits with the weekly section", () => {
    const session = createLeaderboardSession({ ownerId: "user", requestedBy: "Trader", page: 1, kind: "dungeons" });
    const card = createLeaderboardCard("Row\n".repeat(900), "Page 1 of 1", session, "Weekly\n".repeat(400)).toJSON();
    expect(countDisplayableText(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    expect(countComponents(card)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
  });
});
