import { describe, expect, it, vi } from "vitest";

import type { WeeklyBoard } from "../../../../src/infrastructure/http/dashboard/DashboardWeeklyClient.js";
import { buildWeeklyRecap, postWeeklyRecaps, readWeeklyRecapConfig, recapMarker } from "../../../../src/modules/players/leaderboard/weeklyRecap.js";
import { parseHallOfFame } from "../../../../src/infrastructure/http/dashboard/DashboardHallOfFameClient.js";
import { formatHallOfFame } from "../../../../src/modules/players/leaderboard/hallOfFame.js";

const board = (winners: WeeklyBoard["last"]): WeeklyBoard => ({ weekId: "2026-11-30", endsAt: 1, standings: [], prizes: [], last: winners });
const solaris = board({ weekId: "2026-11-23", winners: [{ rank: 1, name: "Vox", gain: "447216", prize: "500000", payment: "paid" }, { rank: 2, name: "Chani", gain: "1000", prize: "0", payment: null }] });

describe("weekly race results post", () => {
  it("reads its channel and optional role", () => {
    expect(readWeeklyRecapConfig({})).toBeNull();
    expect(readWeeklyRecapConfig({ WEEKLY_RECAP_CHANNEL_ID: "123456789012345678", WEEKLY_RECAP_ROLE_ID: "223456789012345678" })).toEqual({ channelId: "123456789012345678", roleId: "223456789012345678" });
    expect(() => readWeeklyRecapConfig({ WEEKLY_RECAP_CHANNEL_ID: "x" })).toThrow();
  });

  it("lists last week's podium with prizes and a marker", () => {
    const recap = buildWeeklyRecap(solaris, "solaris")!;
    expect(recap.content).toContain("Weekly Solaris race results");
    expect(recap.content).toContain("🥇 Vox — +447,216 · won **500,000** Solaris");
    expect(recap.content).not.toContain("(paid)");
    expect(recap.content.endsWith(recapMarker("solaris", "2026-11-23"))).toBe(true);
    expect(buildWeeklyRecap(board(null), "dungeons")).toBeNull();
    expect(buildWeeklyRecap(board({ weekId: "2026-11-23", winners: [] }), "dungeons")).toBeNull();
  });

  it("posts the PvP and playtime results with a bank reminder", () => {
    const pvp = board({ weekId: "2026-11-23", winners: [{ rank: 1, name: "Feyd", kills: 31, prize: "300000", payment: "waiting" }] });
    const recap = buildWeeklyRecap(pvp, "pvp")!;
    expect(recap.content).toContain("Weekly PvP race results");
    expect(recap.content).toContain("🥇 Feyd — 31 kills · won **300,000** Solaris");
    expect(recap.content).toContain("player bank");
    expect(recap.content.endsWith(recapMarker("pvp", "2026-11-23"))).toBe(true);
    expect(recapMarker("playtime", "2026-11-23")).toBe("-# Playtime race · week of 2026-11-23");
    expect(buildWeeklyRecap(solaris, "solaris")!.content).not.toContain("player bank");
  });

  it("posts each week once, using the channel history as the record", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const history: Array<{ author: { id: string }; content: string }> = [];
    const channel = { send, messages: { fetch: vi.fn(() => Promise.resolve(new Map(history.map((message, index) => [String(index), message])))) } };
    const weekly = { getWeekly: vi.fn().mockResolvedValue({ solaris, dungeons: null, fetchedAt: 0 }) };
    expect(await postWeeklyRecaps("bot", channel as never, weekly)).toBe(1);
    history.push({ author: { id: "bot" }, content: send.mock.calls[0]![0].content });
    expect(await postWeeklyRecaps("bot", channel as never, weekly)).toBe(0);
  });
});

describe("hall of fame", () => {
  const feed = {
    ok: true,
    apiVersion: "1",
    weeks: [{ weekId: "2026-11-23", solaris: [{ place: 1, name: "Vox", gain: "9000", prize: "5" }], dungeons: [{ place: 1, name: "Chani", runs: 12, prize: "0" }] }, { weekId: "bad" }],
    champions: { solaris: [{ name: "Vox", wins: 2, podiums: 3 }], dungeons: [] },
  };

  it("parses the dashboard feed and drops malformed weeks", () => {
    const hall = parseHallOfFame(feed, 1);
    expect(hall.weeks).toHaveLength(1);
    expect(() => parseHallOfFame({ ok: true })).toThrow();
  });

  it("shows the most wins and recent weeks", () => {
    const text = formatHallOfFame(parseHallOfFame(feed));
    expect(text).toContain("🥇 Vox — wins: **2** · podiums: 3");
    expect(text).toContain("**Week of 2026-11-23** — 💰 Vox (+9,000) · 🗡️ Chani (12)");
    expect(formatHallOfFame({ weeks: [], champions: { solaris: [], dungeons: [] }, fetchedAt: 0 })).toContain("No weekly race has closed");
  });
});

import { locatePlayer } from "../../../../src/modules/players/leaderboard/solariLeaderboardBrowser.js";

describe("leaderboard player search", () => {
  const session = (find: string) => ({ id: "s", kind: "pvp" as const, ownerId: "o", requestedBy: "r", page: 1, totalPages: 1, touchedAt: 0, find });
  const names = Array.from({ length: 25 }, (_, index) => `Player ${index + 1}`).concat("Chani Kynes", "Léto");

  it("jumps to the page holding the character and says their rank", () => {
    const search = session("chani");
    expect(locatePlayer(search, names)).toBe("📍 **Chani Kynes** is ranked **#26**.");
    expect(search.page).toBe(3);
    expect(search.find).toBeUndefined();
    expect(locatePlayer(session("leto"), names)).toContain("#27");
    expect(locatePlayer(session("Player 1"), names)).toContain("#1**");
  });

  it("says so when nobody matches, and does nothing without a search", () => {
    expect(locatePlayer(session("nobody"), names)).toBe("🔎 No ranked character matches **nobody**.");
    expect(locatePlayer({ ...session("x"), find: undefined }, names)).toBeNull();
  });
});
