import { describe, expect, it, vi } from "vitest";

import { fetchOnlinePlayerCount, fetchPlayerActivity, toPlayers } from "../../../../src/modules/players/activity/playerActivity.js";

const page = (rows: unknown[], totalCount = rows.length) => ({ rows, totalCount });

describe("player activity", () => {
  it("keeps one entry per character, sorted by name", () => {
    const players = toPlayers([
      { actor_id: 2, character_name: "stilgar" },
      { actor_id: 1, character_name: "Chani" },
      { actor_id: 1, character_name: "Chani" },
      { funcom_id: "Acc#1", character_name: "No Id" },
      { funcom_id: "Acc#2", character_name: "No Id" },
      { actor_id: 3 },
      "not a row",
    ]);
    expect(players.map((player) => player.name)).toEqual(["Chani", "No Id", "No Id", "stilgar", "Unknown player"]);
  });

  it("reads each character's last logout from the Console when it has one", () => {
    const now = Date.UTC(2026, 11, 11);
    const players = toPlayers([
      { actor_id: 1, character_name: "Iso", last_logout_time: "2026-12-10T12:00:00Z" },
      { actor_id: 2, character_name: "Seconds", lastLogoutTime: Date.UTC(2026, 11, 9) / 1_000 },
      { actor_id: 3, character_name: "Millis", last_seen: String(Date.UTC(2026, 11, 8)) },
      { actor_id: 4, character_name: "Placeholder", last_logout_time: 0 },
      { actor_id: 5, character_name: "Future", last_logout_time: now + 3_600_000 },
      { actor_id: 6, character_name: "Garbage", last_logout_time: "soon" },
      { actor_id: 7, character_name: "Twice", last_logout_time: "2026-12-01T00:00:00Z" },
      { actor_id: 7, character_name: "Twice", last_logout_time: "2026-12-02T00:00:00Z" },
    ], now);
    expect(Object.fromEntries(players.map((player) => [player.name, player.lastSeen]))).toEqual({
      Future: undefined,
      Garbage: undefined,
      Iso: Date.UTC(2026, 11, 10, 12),
      Millis: Date.UTC(2026, 11, 8),
      Placeholder: undefined,
      Seconds: Date.UTC(2026, 11, 9),
      Twice: Date.UTC(2026, 11, 2),
    });
  });

  it("reads who is online and offline, and counts a character in both lists as online", async () => {
    const call = vi.fn().mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => Promise.resolve(options.query.status === "online"
      ? page([{ actor_id: 1, character_name: "Paul" }, { actor_id: 2, character_name: "Chani" }])
      : page([{ actor_id: 2, character_name: "Chani" }, { actor_id: 3, character_name: "Jessica" }])));
    const snapshot = await fetchPlayerActivity({ call }, 7);
    expect(snapshot.online.map((player) => player.name)).toEqual(["Chani", "Paul"]);
    expect(snapshot.offline?.map((player) => player.name)).toEqual(["Jessica"]);
    expect(snapshot).toMatchObject({ offlineTruncated: false, generatedAt: 7 });
    expect(call.mock.calls.map(([, route, options]) => [route, options])).toEqual([
      ["/api/players", { query: { status: "online", page: 0, pageSize: 100 } }],
      ["/api/players", { query: { status: "offline", page: 0, pageSize: 100 } }],
    ]);
  });

  it("counts a row in the online list whose own status says Offline as offline, like the dashboard", async () => {
    const call = vi.fn().mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => Promise.resolve(options.query.status === "online"
      ? page([
        { actor_id: 1, character_name: "Paul", actual_online_status: "Online" },
        { actor_id: 2, character_name: "Chani", online_status: " offline " },
        { actor_id: 4, character_name: "Gurney" },
      ])
      : page([{ actor_id: 3, character_name: "Jessica" }])));
    const snapshot = await fetchPlayerActivity({ call });
    expect(snapshot.online.map((player) => player.name)).toEqual(["Gurney", "Paul"]);
    expect(snapshot.offline?.map((player) => player.name)).toEqual(["Chani", "Jessica"]);

    const offlineFails = vi.fn().mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => options.query.status === "online"
      ? Promise.resolve(page([{ actor_id: 2, character_name: "Chani", onlineStatus: "Offline" }]))
      : Promise.reject(new Error("timeout")));
    expect((await fetchPlayerActivity({ call: offlineFails })).online).toEqual([]);
  });

  it("pages the offline list and marks a list longer than it reads", async () => {
    const full = page(Array.from({ length: 100 }, (_, index) => ({ actor_id: index + 10, character_name: `P${index}` })), 5_000);
    const call = vi.fn().mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => Promise.resolve(options.query.status === "online" ? page([]) : full));
    const snapshot = await fetchPlayerActivity({ call });
    expect(call).toHaveBeenCalledTimes(21);
    expect(snapshot.offlineTruncated).toBe(true);
    expect(snapshot.offline).toHaveLength(100);
  });

  it("keeps the online count when only the offline list fails, and fails when the online list does", async () => {
    const offlineFails = vi.fn().mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => options.query.status === "online"
      ? Promise.resolve(page([{ actor_id: 1, character_name: "Paul" }]))
      : Promise.reject(new Error("timeout")));
    const snapshot = await fetchPlayerActivity({ call: offlineFails });
    expect(snapshot.online).toHaveLength(1);
    expect(snapshot.offline).toBeNull();
    await expect(fetchPlayerActivity({ call: vi.fn().mockResolvedValue({}) })).rejects.toThrow("Invalid player directory response.");
  });

  it("counts only the online list for the stat counters, with the same Offline rule and no offline read", async () => {
    const call = vi.fn().mockResolvedValue(page([
      { actor_id: 1, character_name: "Paul" },
      { actor_id: 1, character_name: "Paul" },
      { actor_id: 2, character_name: "Chani", actual_online_status: "Offline" },
      { actor_id: 3, character_name: "Gurney" },
    ]));
    await expect(fetchOnlinePlayerCount({ call })).resolves.toBe(2);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]?.[2]).toEqual({ query: { status: "online", page: 0, pageSize: 100 } });
  });
});
