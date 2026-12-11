import { describe, expect, it, vi } from "vitest";

import { parseServerState, readStatValues, type StatSources } from "../../../../src/modules/community/stat-counters/statCounterSources";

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
  it("reads only the sources the counters need", async () => {
    const all = sources();
    const result = await readStatValues(all, ["time", "status", "players", "members", "goal", "online", "messages", "boosts"], guildId);
    expect(result).toEqual({ values: { serverState: "online", playersOnline: 2, members: 1234, membersOnline: 87, messages7d: 806, boosts: 7 }, failures: [] });
    expect(all.call).toHaveBeenCalledWith("GET", "/api/server/status", { query: { raw: 0 }, cacheTtlMs: 15_000 });
    expect(all.countMessages).toHaveBeenCalledWith(guildId, 7);

    const some = sources();
    expect(await readStatValues(some, ["time", "members"], guildId)).toEqual({ values: { members: 1234, membersOnline: 87, boosts: 7 }, failures: [] });
    expect(some.call).not.toHaveBeenCalled();
    expect(some.countMessages).not.toHaveBeenCalled();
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
    expect(result.values).toEqual({ members: 40, membersOnline: null, boosts: 0 });
  });

  it("reads the server state from the structured summary or the legacy output", () => {
    expect(parseServerState({ data: { summary: { overall: "STARTING" } } })).toBe("starting");
    expect(parseServerState({ stdout: "=== Dune status ===\nOverall: READY\nRegion: US" })).toBe("online");
    expect(parseServerState({ stdout: "nothing useful" })).toBe("unknown");
    expect(parseServerState(null)).toBe("unknown");
  });
});
