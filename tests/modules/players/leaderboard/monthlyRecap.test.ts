import { describe, expect, it, vi } from "vitest";

import type { MonthlyBaseline, MonthlyBoards, MonthlyLeaderboardStorage } from "../../../../src/infrastructure/database/leaderboards/MonthlyLeaderboardRepository.js";
import {
  buildMonthlyRecap,
  dashboardBoardLinks,
  monthKey,
  monthLabel,
  previousMonth,
  recapMarker,
  runMonthlyRecap,
  type BoardReaders,
  type RecapChannel,
} from "../../../../src/modules/players/leaderboard/monthlyRecap.js";

const DEC = new Date("2026-12-01T05:10:00Z");
const JAN = new Date("2027-01-01T05:10:00Z");

function baseline(month: string, boards: MonthlyBoards, takenAt: Date, postedAt: Date | null = null): MonthlyBaseline {
  return { month, boards, takenAt, postedAt };
}

const START: MonthlyBoards = {
  solaris: { a: { name: "Ana", balance: "1000" }, b: { name: "Bo", balance: "5000" }, c: { name: "Cy", balance: "3000" } },
  playtime: { a: { name: "Ana", seconds: 3_600 }, b: { name: "Bo", seconds: 36_000 } },
  pvp: { Ana: { kills: 1, deaths: 2 }, Bo: { kills: 10, deaths: 0 } },
  dungeons: { "DA_Dgn_012_OldCistern:2": { durationMs: 600_000, runCount: 4, party: ["Bo"] } },
};
const END: MonthlyBoards = {
  // Ana climbs from third to first; Dee is new (her start balance is unknown, so she is no climber).
  solaris: { a: { name: "Ana", balance: "90000000000000000000" }, b: { name: "Bo", balance: "5000" }, c: { name: "Cy", balance: "3500" }, d: { name: "Dee", balance: "8000" } },
  playtime: { a: { name: "Ana", seconds: 50_000 }, b: { name: "Bo", seconds: 36_000 }, d: { name: "Dee", seconds: 7_200 } },
  pvp: { Ana: { kills: 12, deaths: 3 }, Bo: { kills: 11, deaths: 1 } },
  dungeons: {
    "DA_Dgn_012_OldCistern:2": { durationMs: 500_000, runCount: 9, party: ["Ana", "Bo"] },
    "DA_Dgn_089_Radiation:1": { durationMs: 900_000, runCount: 1, party: ["Cy"] },
  },
};

describe("monthly recap months (#59)", () => {
  it("names New York months and steps back across a year", () => {
    expect(monthKey(Date.parse("2027-01-01T05:00:00Z"))).toBe("2027-01");
    expect(monthKey(Date.parse("2027-01-01T04:59:59Z"))).toBe("2026-12");
    expect(previousMonth("2027-01")).toBe("2026-12");
    expect(previousMonth("2027-10")).toBe("2027-09");
    expect(monthLabel("2026-12")).toBe("December 2026");
  });
});

describe("monthly recap post (#59)", () => {
  const post = buildMonthlyRecap("2026-12", baseline("2026-12", START, DEC), baseline("2027-01", END, JAN), "https://dash.example.com/app");

  it("shows each board's top players and biggest climbers", () => {
    expect(post).not.toBeNull();
    const text = post!;
    expect(text).toContain("## Monthly leaderboard recap: December 2026");
    expect(text).toContain(`-# Counted from <t:${DEC.getTime() / 1000}:D> to <t:${JAN.getTime() / 1000}:D>`);
    // Solaris: richest first, big balances kept exact, climbers ranked by gain with places climbed.
    expect(text).toContain("🥇 Ana — **90,000,000,000,000,000,000** Solari");
    expect(text).toContain("🥈 Dee — **8,000** Solari");
    expect(text).toContain("Ana — +89,999,999,999,999,999,000 Solari (up 2 places)");
    expect(text).toContain("Cy — +500 Solari");
    expect(text).not.toMatch(/Dee — \+/);
    // Playtime: a new character counts from zero.
    expect(text).toContain("Ana — 12h 53m played (up 1 place)");
    expect(text).toContain("Dee — 2h 0m played");
    // PvP: kills gained this month.
    expect(text).toContain("🥇 Ana — **12 kills**");
    expect(text).toContain("Ana — +11 kills (up 1 place)");
    expect(text).toContain("Bo — +1 kill");
  });

  it("lists dungeon records beaten or set during the month and the runs", () => {
    expect(post).toContain("Dungeon runs this month: **6**");
    expect(post).toContain("Old Cistern · Difficulty 2 — **8:20.0** by Ana, Bo");
    expect(post).toContain("Radiation · Difficulty 1 — **15:00.0** by Cy");
  });

  it("links the dashboard's boards and ends with the marker", () => {
    expect(post).toContain("[Solaris](https://dash.example.com/solaris)");
    expect(post).toContain("[Dungeons](https://dash.example.com/dungeons)");
    expect(post!.split("\n").at(-1)).toBe(recapMarker("2026-12"));
  });

  it("falls back to /leaderboard without an HTTPS dashboard address", () => {
    expect(dashboardBoardLinks(undefined)).toBeNull();
    expect(dashboardBoardLinks("http://dash.example.com")).toBeNull();
    expect(dashboardBoardLinks("https://user:pass@dash.example.com")).toBeNull();
    const text = buildMonthlyRecap("2026-12", baseline("2026-12", START, DEC), baseline("2027-01", END, JAN), undefined)!;
    expect(text).toContain("See the full boards with `/leaderboard`.");
  });

  it("leaves out a board missing from either snapshot, and is null when nothing moved", () => {
    const text = buildMonthlyRecap("2026-12", baseline("2026-12", { pvp: START.pvp }, DEC), baseline("2027-01", END, JAN), undefined)!;
    expect(text).toContain("### PvP");
    expect(text).not.toContain("### Solaris");
    expect(buildMonthlyRecap("2026-12", baseline("2026-12", {}, DEC), baseline("2027-01", {}, JAN), undefined)).toBeNull();
    expect(buildMonthlyRecap("2026-12", baseline("2026-12", { pvp: {} }, DEC), baseline("2027-01", { pvp: {} }, JAN), undefined)).toBeNull();
  });

  it("escapes names and stays under Discord's message limit with the marker kept", () => {
    const many = (prefix: string) => Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`${prefix}${index}`, { durationMs: 1_000 + index, runCount: 1, party: Array.from({ length: 16 }, () => "x".repeat(40)) }]));
    const start = baseline("2026-12", { ...START, solaris: { a: { name: "*Ana*", balance: "1" } } }, DEC);
    const end = baseline("2027-01", { ...END, solaris: { a: { name: "*Ana*", balance: "2" } }, dungeons: many("DA_Dgn_") }, JAN);
    const text = buildMonthlyRecap("2026-12", start, end, "https://dash.example.com")!;
    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text).toContain("\\*Ana\\*");
    expect(text.split("\n").at(-1)).toBe(recapMarker("2026-12"));
  });
});

function memoryStorage(rows: MonthlyBaseline[] = []) {
  const store = new Map(rows.map((row) => [row.month, { ...row }]));
  const storage: MonthlyLeaderboardStorage = {
    initialize: () => Promise.resolve(),
    get: (month) => Promise.resolve(store.get(month) ?? null),
    save: (month, boards, takenAt) => {
      if (store.has(month)) return Promise.resolve(false);
      store.set(month, { month, boards, takenAt, postedAt: null });
      return Promise.resolve(true);
    },
    markPosted: (month, postedAt) => {
      const row = store.get(month);
      if (row) row.postedAt = postedAt;
      return Promise.resolve();
    },
    pruneBefore: (month) => {
      let removed = 0;
      for (const key of [...store.keys()]) if (key < month && store.delete(key)) removed++;
      return Promise.resolve(removed);
    },
  };
  return { storage, store };
}

function readers(boards: MonthlyBoards, failing: Array<keyof MonthlyBoards> = []): BoardReaders {
  const read = <K extends keyof MonthlyBoards>(key: K) => () => (failing.includes(key) ? Promise.reject(new Error(`${key} down`)) : Promise.resolve(boards[key]));
  return { solaris: read("solaris"), pvp: read("pvp"), playtime: read("playtime"), dungeons: read("dungeons") };
}

function fakeChannel(history: string[] = []) {
  const send = vi.fn<RecapChannel["send"]>(() => Promise.resolve(undefined));
  const channel: RecapChannel = { send, recentOwnMessages: () => Promise.resolve(history) };
  return { channel, send };
}

const log = { info: vi.fn<(message: string) => void>(), warn: vi.fn<(message: string, error?: unknown) => void>() };

describe("monthly recap check (#59)", () => {
  it("takes this month's snapshot, then posts last month's recap once", async () => {
    const { storage, store } = memoryStorage([baseline("2026-12", START, DEC), baseline("2026-10", {}, DEC)]);
    const { channel, send } = fakeChannel();
    const deps = { storage, boards: readers(END), channel: () => Promise.resolve(channel), dashboardUrl: undefined, now: () => JAN.getTime() };
    expect(await runMonthlyRecap(deps, log)).toEqual({ snapshot: true, posted: true });
    expect(send).toHaveBeenCalledTimes(1);
    const options = send.mock.calls[0]![0];
    expect(options.content).toContain("December 2026");
    expect(options.allowedMentions).toEqual({ parse: [] });
    expect(store.get("2027-01")?.boards).toEqual(END);
    expect(store.get("2026-12")?.postedAt).toEqual(JAN);
    expect(store.has("2026-10")).toBe(false);

    // A later check this month changes nothing.
    expect(await runMonthlyRecap(deps, log)).toEqual({ snapshot: false, posted: false });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not post again when the marker is already in the channel (crash after the send)", async () => {
    const { storage, store } = memoryStorage([baseline("2026-12", START, DEC), baseline("2027-01", END, JAN)]);
    const { channel, send } = fakeChannel([`old\n${recapMarker("2026-12")}`]);
    await runMonthlyRecap({ storage, boards: readers(END), channel: () => Promise.resolve(channel), dashboardUrl: undefined, now: () => JAN.getTime() + 60_000 }, log);
    expect(send).not.toHaveBeenCalled();
    expect(store.get("2026-12")?.postedAt).not.toBeNull();
  });

  it("posts nothing in the first month: there is no earlier snapshot", async () => {
    const { storage, store } = memoryStorage();
    const { channel, send } = fakeChannel();
    expect(await runMonthlyRecap({ storage, boards: readers(START), channel: () => Promise.resolve(channel), dashboardUrl: undefined, now: () => DEC.getTime() }, log)).toEqual({ snapshot: true, posted: false });
    expect(send).not.toHaveBeenCalled();
    expect(store.has("2026-12")).toBe(true);
  });

  it("waits for a failed board early in the month, then snapshots without it", async () => {
    const { storage, store } = memoryStorage([baseline("2026-12", START, DEC)]);
    const { channel, send } = fakeChannel();
    const early = { storage, boards: readers(END, ["pvp"]), channel: () => Promise.resolve(channel), dashboardUrl: undefined, now: () => JAN.getTime() };
    expect(await runMonthlyRecap(early, log)).toEqual({ snapshot: false, posted: false });
    expect(store.has("2027-01")).toBe(false);

    const late = { ...early, now: () => Date.parse("2027-01-01T12:00:00Z") };
    expect(await runMonthlyRecap(late, log)).toEqual({ snapshot: true, posted: true });
    expect(store.get("2027-01")?.boards.pvp).toBeUndefined();
    expect(send.mock.calls[0]![0].content).not.toContain("### PvP");
  });

  it("keeps last month unposted when the channel cannot be reached, so the next check retries", async () => {
    const { storage, store } = memoryStorage([baseline("2026-12", START, DEC), baseline("2027-01", END, JAN)]);
    const deps = { storage, boards: readers(END), channel: () => Promise.reject(new Error("Missing Access")), dashboardUrl: undefined, now: () => JAN.getTime() };
    await expect(runMonthlyRecap(deps, log)).rejects.toThrow("Missing Access");
    expect(store.get("2026-12")?.postedAt).toBeNull();
  });

  it("marks a month with nothing to show as handled without posting", async () => {
    const { storage, store } = memoryStorage([baseline("2026-12", {}, DEC), baseline("2027-01", {}, JAN)]);
    const { channel, send } = fakeChannel();
    expect(await runMonthlyRecap({ storage, boards: readers({}), channel: () => Promise.resolve(channel), dashboardUrl: undefined, now: () => JAN.getTime() }, log)).toEqual({ snapshot: false, posted: false });
    expect(send).not.toHaveBeenCalled();
    expect(store.get("2026-12")?.postedAt).not.toBeNull();
  });
});
