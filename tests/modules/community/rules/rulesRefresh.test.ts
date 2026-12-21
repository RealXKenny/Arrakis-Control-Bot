import type { Client } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn(), ensure: vi.fn() }));
vi.mock("../../../../src/modules/community/rules/rulesPanel.js", () => ({ readRules: mocks.read, ensureRulesPanel: mocks.ensure }));
vi.mock("../../../../src/shared/process/shardIdentity.js", () => ({ isPrimaryShard: () => true }));
import { REFRESH_MINUTES, startRulesRefresh } from "../../../../src/modules/community/rules/rulesRefresh.js";

afterEach(() => vi.useRealTimers());

describe("rules post refresh", () => {
  it("starts only with a rules channel and the dashboard feed", () => {
    expect(startRulesRefresh({ discordRulesChannelId: "1" } as unknown as Client)).toBeUndefined();
    expect(startRulesRefresh({ dashboardRules: {} } as unknown as Client)).toBeUndefined();
  });

  it("rebuilds the post only when the revision or notice changed", async () => {
    vi.useFakeTimers();
    const client = { discordRulesChannelId: "1", dashboardRules: {} } as unknown as Client;
    const reading = (revision: number, notice: number | null) => ({ book: {}, revision, notice: notice === null ? null : { revision: notice } });
    mocks.read.mockResolvedValueOnce(reading(3, null)).mockResolvedValueOnce(reading(3, null)).mockResolvedValueOnce(reading(4, 4));
    mocks.ensure.mockResolvedValue(undefined);
    const timer = startRulesRefresh(client)!;
    for (let tick = 0; tick < 3; tick++) await vi.advanceTimersByTimeAsync(REFRESH_MINUTES * 60_000);
    clearInterval(timer);
    expect(mocks.read).toHaveBeenCalledTimes(3);
    expect(mocks.ensure).toHaveBeenCalledTimes(2);
    expect(mocks.ensure).toHaveBeenLastCalledWith(client, "1", reading(4, 4));
  });
});
