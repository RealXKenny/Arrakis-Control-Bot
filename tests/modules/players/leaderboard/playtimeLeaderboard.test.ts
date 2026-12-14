import { describe, expect, it, vi } from "vitest";

import { fetchPlaytimeSnapshot, formatHours, formatPlaytimePage, rankPlaytime } from "../../../../src/modules/players/leaderboard/playtimeLeaderboard.js";

describe("playtime leaderboard", () => {
  it("ranks characters by total playtime and counts unreadable rows", () => {
    const { entries, missing } = rankPlaytime([
      { actor_id: 11, character_name: "Paul", total_playtime_seconds: 3_600 },
      { actor_id: "12", character_name: "Chani", total_playtime_seconds: "7200" },
      { actor_id: 13, character_name: "Stilgar" },
      { actor_id: 14, character_name: "Jessica", total_playtime_seconds: -5 },
      { character_name: "No id", total_playtime_seconds: 99_999 },
      { actor_id: 11, character_name: "Paul", total_playtime_seconds: 60 },
    ]);
    expect(entries.map((entry) => [entry.name, entry.seconds])).toEqual([["Chani", 7_200], ["Paul", 3_600]]);
    expect(missing).toBe(2);
  });

  it("formats total hours and escapes names", () => {
    expect(formatHours(0)).toBe("0h 0m");
    expect(formatHours(1_234_567)).toBe("342h 56m");
    expect(formatHours(4_000_000)).toBe("1,111h 6m");
    const page = formatPlaytimePage(Array.from({ length: 12 }, (_, index) => ({ id: String(index + 1), name: index === 0 ? "**Bold**" : `P${index}`, seconds: 3_600 * (12 - index) })), 2, 10);
    expect(page).toBe("**11.** P10 — **2h 0m**\n**12.** P11 — **1h 0m**");
    expect(formatPlaytimePage([{ id: "1", name: "**Bold**", seconds: 60 }], 1, 10)).toBe("🥇 \\*\\*Bold\\*\\* — **0h 1m**");
    expect(formatPlaytimePage([], 1, 10)).toBe("No playtime has been recorded on this server yet.");
  });

  it("pages the whole player directory", async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ rows: Array.from({ length: 100 }, (_, index) => ({ actor_id: index + 1, character_name: `P${index}`, total_playtime_seconds: index })), totalCount: 101 })
      .mockResolvedValueOnce({ rows: [{ actor_id: 500, character_name: "Last", total_playtime_seconds: 1_000_000 }], totalCount: 101 });
    const snapshot = await fetchPlaytimeSnapshot({ call } as never, 5);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[1]![2]).toEqual({ query: { status: "all", page: 1, pageSize: 100 } });
    expect(snapshot.entries).toHaveLength(101);
    expect(snapshot.entries[0]!.name).toBe("Last");
    await expect(fetchPlaytimeSnapshot({ call: vi.fn().mockResolvedValue({}) } as never)).rejects.toThrow("Invalid player directory response.");
  });
});
