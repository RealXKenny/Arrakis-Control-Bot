import { describe, expect, it, vi } from "vitest";

import { parseGuildWars, parseWeeklyFeed, type WeeklySnapshot } from "../../../../src/infrastructure/http/dashboard/DashboardWeeklyClient.js";
import { formatGuildWarsSection, formatWeeklyFeedSection } from "../../../../src/modules/players/leaderboard/weeklyLeaderboard.js";
import { buildGuildWarsRecap, guildWarsMarker, postWeeklyRecaps } from "../../../../src/modules/players/leaderboard/weeklyRecap.js";

const guildWars = {
  week: {
    id: "2026-12-07",
    endsAt: 1_797_206_400_000,
    standings: [
      { rank: 1, guild: "Crimson *Skies*", kills: 23, deaths: 9, fighters: 4, mvp: "Feyd" },
      { rank: 2, guild: "Sietch Tabr", kills: 11, deaths: 0, fighters: 3, mvp: null },
      { rank: 3, guild: "Broken", kills: -1, deaths: 0 },
    ],
    rivalries: [{ guilds: ["Crimson *Skies*", "Sietch Tabr"], kills: [7, 4] }, { guilds: ["Solo"], kills: [1, 0] }],
  },
  last: { id: "2026-11-30", winners: [{ place: 1, guild: "Sietch Tabr", kills: 40, deaths: 12 }] },
};

describe("guild wars feed", () => {
  it("parses the board and skips malformed rows and rivalries", () => {
    const board = parseGuildWars(guildWars)!;
    expect(board.standings.map((row) => row.guild)).toEqual(["Crimson *Skies*", "Sietch Tabr"]);
    expect(board.rivalries).toEqual([{ guilds: ["Crimson *Skies*", "Sietch Tabr"], kills: [7, 4] }]);
    expect(board.last).toEqual({ weekId: "2026-11-30", winners: [{ rank: 1, guild: "Sietch Tabr", kills: 40, deaths: 12 }] });
    expect(parseGuildWars(null)).toBeNull();
    expect(parseGuildWars({ week: { id: "bad", standings: [], rivalries: [] } })).toBeNull();
  });

  it("is null when an older dashboard does not send it", () => {
    expect(parseWeeklyFeed({ ok: true, apiVersion: "1" }).guildWars).toBeNull();
  });
});

describe("guild wars section", () => {
  it("lists guilds with K/D, top fighter, rivalries and last week's top guilds, escaping names", () => {
    const text = formatGuildWarsSection(parseGuildWars(guildWars))!;
    expect(text).toContain("### Guild wars this week");
    expect(text).toContain("🥇 **Crimson \\*Skies\\*** — **23 kills** · 9 deaths · K/D 2.56 · top fighter Feyd");
    expect(text).toContain("🥈 **Sietch Tabr** — **11 kills** · 0 deaths · K/D 11.00");
    expect(text).toContain("⚔️ Crimson \\*Skies\\* **7–4** Sietch Tabr");
    expect(text).toContain("**Last week's top guilds** · week of 2026-11-30");
    expect(text).toContain("<t:1797206400:R>");
    expect(formatGuildWarsSection(null)).toBeNull();
    expect(formatGuildWarsSection({ ...parseGuildWars(guildWars)!, standings: [], rivalries: [], last: null })).toContain("No guild PvP yet this week.");
  });

  it("joins the PvP race and the guild wars on the PvP board only", () => {
    const snapshot: WeeklySnapshot = { solaris: null, dungeons: null, pvp: null, playtime: null, guildWars: parseGuildWars(guildWars), economy: null, fetchedAt: 0 };
    expect(formatWeeklyFeedSection(snapshot, "pvp")).toContain("Guild wars this week");
    expect(formatWeeklyFeedSection(snapshot, "playtime")).toBeNull();
    expect(formatWeeklyFeedSection(null, "pvp")).toBeNull();
  });
});

describe("guild wars results post", () => {
  it("posts last week's top guilds once, with a marker", async () => {
    const board = parseGuildWars(guildWars);
    const recap = buildGuildWarsRecap(board, "223456789012345678")!;
    expect(recap.content).toContain("<@&223456789012345678>");
    expect(recap.content).toContain("Weekly guild wars results");
    expect(recap.content).toContain("🥇 **Sietch Tabr** — 40 kills · 12 deaths");
    expect(recap.content.endsWith(guildWarsMarker("2026-11-30"))).toBe(true);
    expect(buildGuildWarsRecap({ ...board!, last: null })).toBeNull();

    const send = vi.fn().mockResolvedValue(undefined);
    const history: Array<{ author: { id: string }; content: string }> = [];
    const channel = { send, messages: { fetch: vi.fn(() => Promise.resolve(new Map(history.map((message, index) => [String(index), message])))) } };
    const weekly = { getWeekly: vi.fn().mockResolvedValue({ solaris: null, dungeons: null, pvp: null, playtime: null, guildWars: board, fetchedAt: 0 }) };
    expect(await postWeeklyRecaps("bot", channel as never, weekly)).toBe(1);
    history.push({ author: { id: "bot" }, content: send.mock.calls[0]![0].content });
    expect(await postWeeklyRecaps("bot", channel as never, weekly)).toBe(0);
  });
});
