import { afterEach, describe, expect, it, vi } from "vitest";

import { formatKd, formatPvpPage, getPvpSnapshot, parsePvpBoard, resetPvpSnapshotCache } from "../../../../src/modules/players/leaderboard/pvpLeaderboard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

afterEach(() => resetPvpSnapshotCache());

const row = (name: string, kills: number, deaths: number) => ({ controllerId: String(kills * 100 + deaths + 1), name, kills, deaths, selfDeaths: 4, otherDeaths: 9, unknownDeaths: 0, kd: null });

describe("PvP leaderboard", () => {
  it("ranks by kills, then fewest deaths, and leaves out characters with no PvP", () => {
    const snapshot = parsePvpBoard({ supported: true, leaderboard: [row("Feyd", 5, 2), row("Paul", 9, 4), row("Gurney", 5, 1), row("Worm food", 0, 0), { name: "Broken", kills: -1, deaths: 0 }] });
    expect(snapshot.supported).toBe(true);
    expect(snapshot.entries.map((entry) => entry.name)).toEqual(["Paul", "Gurney", "Feyd"]);
    expect(JSON.stringify(snapshot)).not.toContain("controllerId");
  });

  it("reports a Console that does not record combat", () => {
    expect(parsePvpBoard({ supported: false, status: "unavailable", leaderboard: [] }).supported).toBe(false);
    expect(() => parsePvpBoard({ supported: true })).toThrow("Invalid combat history response.");
  });

  it("formats kills, deaths and K/D, and translates the row", () => {
    expect(formatKd({ name: "A", kills: 7, deaths: 0 })).toBe("7.00");
    expect(formatKd({ name: "A", kills: 9, deaths: 4 })).toBe("2.25");
    const page = formatPvpPage([{ name: "**Paul**", kills: 9, deaths: 1 }], 1, 10);
    expect(page).toBe("🥇 \\*\\*Paul\\*\\* — **9 kills** · 1 death · K/D ratio **9.00**");
    expect(translate("de", page)).toBe("🥇 \\*\\*Paul\\*\\* — **9 Kills** · 1 Tod · K/D-Verhältnis **9.00**");
    expect(formatPvpPage([], 1, 10)).toBe("No PvP kills have been recorded on this server yet.");
  });

  it("reads every row once and shares the snapshot", async () => {
    const call = vi.fn().mockResolvedValue({ supported: true, leaderboard: [row("Paul", 1, 0)] });
    await getPvpSnapshot({ call } as never, 1_000);
    await getPvpSnapshot({ call } as never, 2_000);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith("GET", "/api/players/combat", { query: { leaderboardLimit: "all", killsLimit: 10 } });
  });
});
