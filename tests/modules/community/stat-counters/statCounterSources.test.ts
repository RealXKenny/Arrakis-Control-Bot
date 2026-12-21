import { describe, expect, it, vi } from "vitest";

import { countRoster, parseServerState, readStatValues, type StatSources } from "../../../../src/modules/community/stat-counters/statCounterSources.js";

const guildId = "123456789012345678";

function sources(overrides: Partial<StatSources> = {}): StatSources & { call: ReturnType<typeof vi.fn> } {
  const call = vi.fn().mockImplementation((_method: string, route: string) => Promise.resolve(route === "/api/server/status"
    ? { schemaVersion: 1, ok: true, data: { summary: { overall: "READY" } } }
    : { rows: [{ actor_id: 1, character_name: "Paul" }, { actor_id: 2, character_name: "Chani" }], totalCount: 2 }));
  return {
    call,
    duneApi: { call },
    countMessages: vi.fn().mockResolvedValue(806),
    fetchGuild: vi.fn().mockResolvedValue({ memberCount: 1200, approximateMemberCount: 1234, approximatePresenceCount: 87, premiumSubscriptionCount: 7 }),
    ...overrides,
  };
}

describe("stat counter sources", () => {
  it("counts members without bots, and their statuses when presences are known", async () => {
    const roster = [
      { bot: false, status: "online" },
      { bot: false, status: "idle" },
      { bot: false, status: "dnd" },
      { bot: false, status: "invisible" },
      { bot: false, status: null },
      { bot: true, status: "online" },
      { bot: true, status: null },
    ];
    expect(countRoster(roster, true)).toEqual({ humans: 5, presence: { online: 1, idle: 1, dnd: 1, offline: 2 } });
    expect(countRoster(roster, false)).toEqual({ humans: 5, presence: null });

    const withRoster = await readStatValues(sources({ countMembers: vi.fn().mockResolvedValue(countRoster(roster, true)) }), ["members", "goal", "online", "boosts"], guildId);
    expect(withRoster).toEqual({ values: { members: 5, membersOnline: 3, presence: { online: 1, idle: 1, dnd: 1, offline: 2 }, boosts: 7 }, failures: [] });
    const noPresence = await readStatValues(sources({ countMembers: vi.fn().mockResolvedValue(countRoster(roster, false)) }), ["members"], guildId);
    expect(noPresence.values).toEqual({ members: 5, membersOnline: 87, presence: null, boosts: 7 });
    const failing = await readStatValues(sources({ countMembers: vi.fn().mockRejectedValue(new Error("member list timed out")) }), ["members"], guildId);
    expect(failing).toEqual({ values: {}, failures: [{ source: "guild", error: expect.any(Error) }] });
  });

  it("reads only the sources the counters need", async () => {
    const all = sources();
    const result = await readStatValues(all, ["time", "status", "players", "members", "goal", "online", "messages", "boosts"], guildId);
    expect(result).toEqual({ values: { serverState: "online", playersOnline: 2, members: 1234, membersOnline: 87, presence: null, messages7d: 806, boosts: 7 }, failures: [] });
    expect(all.call).toHaveBeenCalledWith("GET", "/api/server/status", { query: { raw: 0 }, cacheTtlMs: 15_000 });
    expect(all.countMessages).toHaveBeenCalledWith(guildId, 7);

    const some = sources();
    expect(await readStatValues(some, ["time", "members"], guildId)).toEqual({ values: { members: 1234, membersOnline: 87, presence: null, boosts: 7 }, failures: [] });
    expect(some.call).not.toHaveBeenCalled();
    expect(some.countMessages).not.toHaveBeenCalled();
  });

  it("reads the storm the way /storm does, and reports when it cannot", async () => {
    const timeline = { warningAt: 1, buildUpAt: 2, peakAt: 3, wipeAt: 4, lastWipeAt: null, source: "schedule" as const };
    const loadStorm = vi.fn().mockResolvedValue(timeline);
    expect(await readStatValues(sources({ loadStorm }), ["storm"], guildId)).toEqual({ values: { storm: timeline }, failures: [] });
    const failed = await readStatValues(sources({ loadStorm: vi.fn().mockRejectedValue(new Error("no schedule")) }), ["storm"], guildId);
    expect(failed).toEqual({ values: {}, failures: [{ source: "storm", error: expect.any(Error) }] });
  });

  it("reports a failed source and still reads the others", async () => {
    const failing = sources({ fetchGuild: vi.fn().mockRejectedValue(new Error("Discord down")), countMessages: undefined });
    const result = await readStatValues(failing, ["players", "members", "messages"], guildId);
    expect(result.values).toEqual({ playersOnline: 2 });
    expect(result.failures.map((failure) => failure.source).sort()).toEqual(["guild", "messages"]);
    const noConsole = await readStatValues(sources({ duneApi: undefined }), ["status"], guildId);
    expect(noConsole.failures).toEqual([{ source: "status", error: expect.any(Error) }]);
  });

  it("falls back to Discord's cached member count and zero boosts", async () => {
    const result = await readStatValues(sources({ fetchGuild: vi.fn().mockResolvedValue({ memberCount: 40, approximateMemberCount: null, approximatePresenceCount: null, premiumSubscriptionCount: null }) }), ["members", "online", "boosts"], guildId);
    expect(result.values).toEqual({ members: 40, membersOnline: null, presence: null, boosts: 0 });
  });

  it("reads the server state from the structured summary or the legacy output", () => {
    expect(parseServerState({ data: { summary: { overall: "STARTING" } } })).toBe("starting");
    expect(parseServerState({ stdout: "=== Dune status ===\nOverall: READY\nRegion: US" })).toBe("online");
    expect(parseServerState({ stdout: "nothing useful" })).toBe("unknown");
    expect(parseServerState(null)).toBe("unknown");
  });
});
