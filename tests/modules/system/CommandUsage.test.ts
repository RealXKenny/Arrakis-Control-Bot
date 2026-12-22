import { describe, expect, it, vi } from "vitest";

import { CommandUsageRepository, type CommandUsageStorage } from "../../../src/infrastructure/database/stats/CommandUsageRepository.js";
import { BotStatsRepository } from "../../../src/infrastructure/database/stats/BotStatsRepository.js";
import { COMMAND_USAGE_KEEP_DAYS, COMMAND_USAGE_MAX_NAMES, CommandUsageRecorder, commandUsageSection } from "../../../src/modules/system/CommandUsage.js";

function storage(overrides: Partial<CommandUsageStorage> = {}) {
  const added: Array<{ day: string; counts: Record<string, number> }> = [];
  const store: CommandUsageStorage & { added: typeof added } = {
    added,
    initialize: vi.fn(() => Promise.resolve()),
    add: vi.fn((day: string, counts: ReadonlyMap<string, number>) => {
      added.push({ day, counts: Object.fromEntries(counts) });
      return Promise.resolve();
    }),
    prune: vi.fn(() => Promise.resolve(0)),
    ...overrides,
  };
  return store;
}

function recorder(store: CommandUsageStorage, now: { value: Date }, prune = true) {
  const warn = vi.fn();
  const info = vi.fn();
  return { warn, info, usage: new CommandUsageRecorder(store, { intervalMs: 60_000, prune, warn, info, now: () => now.value }) };
}

describe("CommandUsageRecorder", () => {
  it("counts uses per New York day and command and stores them in one write per day", async () => {
    const now = { value: new Date("2027-06-11T03:59:00Z") };
    const store = storage();
    const { usage } = recorder(store, now);
    usage.record("bank balance");
    usage.record("bank balance");
    usage.record("<@123> not a command");
    now.value = new Date("2027-06-11T04:00:30Z");
    usage.record("help");
    expect(usage.pendingUses()).toBe(4);
    await usage.flush();
    expect(store.added).toEqual([
      { day: "2027-06-10", counts: { "bank balance": 2, other: 1 } },
      { day: "2027-06-11", counts: { help: 1 } },
    ]);
    expect(usage.pendingUses()).toBe(0);
    await usage.flush();
    expect(store.added).toHaveLength(2);
  });

  it("keeps the counts after a failed write, warns once and stores them with later uses", async () => {
    const now = { value: new Date("2027-06-10T12:00:00Z") };
    let fail = true;
    const store = storage();
    const add = store.add;
    store.add = vi.fn((day: string, counts: ReadonlyMap<string, number>) => (fail ? Promise.reject(new Error("db down")) : add(day, counts)));
    const { usage, warn, info } = recorder(store, now);
    usage.record("help");
    await usage.flush();
    usage.record("help");
    await usage.flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(usage.pendingUses()).toBe(2);
    fail = false;
    await usage.flush();
    expect(store.added).toEqual([{ day: "2027-06-10", counts: { help: 2 } }]);
    expect(info).toHaveBeenCalledWith("Command usage counts are stored again.");
  });

  it("prunes old days once per New York day, and only when asked to", async () => {
    const now = { value: new Date("2027-06-10T12:00:00Z") };
    const store = storage();
    const { usage } = recorder(store, now);
    await usage.flush();
    await usage.flush();
    expect(store.prune).toHaveBeenCalledTimes(1);
    expect(store.prune).toHaveBeenCalledWith(COMMAND_USAGE_KEEP_DAYS);
    now.value = new Date("2027-06-11T04:01:00Z");
    await usage.flush();
    expect(store.prune).toHaveBeenCalledTimes(2);

    const other = storage();
    await recorder(other, now, false).usage.flush();
    expect(other.prune).not.toHaveBeenCalled();
  });

  it("stores what is pending on stop", async () => {
    const store = storage();
    const { usage } = recorder(store, { value: new Date("2027-06-10T12:00:00Z") });
    usage.start();
    usage.record("help");
    await usage.stop();
    expect(store.added).toEqual([{ day: "2027-06-10", counts: { help: 1 } }]);
  });
});

describe("commandUsageSection", () => {
  it("sorts used commands, lists known commands nobody used and drops bad rows", () => {
    const section = commandUsageSection(
      [
        { command: "help", uses: "40" },
        { command: "bank balance", uses: "40" },
        { command: "Report message", uses: 7 },
        { command: "other", uses: "3" },
        { command: "@everyone <script>", uses: 9 },
        { command: "trade offer", uses: "0" },
      ],
      "2027-05-12",
      ["help", "bank balance", "trade offer", "poll create", "poll create"],
    );
    expect(section).toEqual({
      days: 30,
      since: "2027-05-12",
      total: 90,
      used: [
        { name: "bank balance", uses: 40 },
        { name: "help", uses: 40 },
        { name: "Report message", uses: 7 },
        { name: "other", uses: 3 },
      ],
      unused: ["poll create", "trade offer"],
    });
  });

  it("caps both lists and refuses a malformed first day", () => {
    const names = Array.from({ length: 400 }, (_, index) => `command ${index}`);
    const section = commandUsageSection(names.map((command) => ({ command, uses: 1 })), "June 1st", [...names, ...names.map((name) => `${name} unused`)]);
    expect(section.since).toBeNull();
    expect(section.total).toBe(400);
    expect(section.used).toHaveLength(COMMAND_USAGE_MAX_NAMES);
    expect(section.unused).toHaveLength(COMMAND_USAGE_MAX_NAMES);
  });
});

describe("CommandUsageRepository", () => {
  it("adds every command of a day in one parameterized upsert and skips empty counts", async () => {
    const query = vi.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));
    const repository = new CommandUsageRepository({ query } as never);
    await repository.add("2027-06-10", new Map([["help", 2], ["bank balance", 1], ["zero", 0]]));
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("ON CONFLICT (day, command) DO UPDATE SET uses = bot_command_usage.uses + EXCLUDED.uses");
    expect(params).toEqual(["2027-06-10", ["help", "bank balance"], [2, 1]]);
    await repository.add("2027-06-10", new Map([["zero", 0]]));
    expect(query).toHaveBeenCalledTimes(1);
    await expect(repository.add("10 June", new Map([["help", 1]]))).rejects.toThrow("Invalid usage day");
  });

  it("reads the stats section from the last 30 days with the known commands", async () => {
    const query = vi.fn((sql: string) =>
      Promise.resolve(sql.includes("MIN(day)") ? { rows: [{ since: "2027-06-01" }] } : { rows: [{ command: "help", uses: "5" }] }),
    );
    const result = await new BotStatsRepository({ query } as never, () => ["help", "poll create"]).read(new Set(["commandUsage"]), vi.fn());
    expect(result.commandUsage).toEqual({ days: 30, since: "2027-06-01", total: 5, used: [{ name: "help", uses: 5 }], unused: ["poll create"] });
    expect(query.mock.calls.every(([sql]) => sql.includes("- 29"))).toBe(true);
  });
});
