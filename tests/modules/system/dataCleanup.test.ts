import { describe, expect, it, vi } from "vitest";

import { loadDataCleanupConfig, type DataCleanupConfig } from "../../../src/infrastructure/config/dataCleanup.js";
import type { CleanupKind, DataCleanupStorage } from "../../../src/infrastructure/database/maintenance/DataCleanupRepository.js";
import { createDataCleanupTick, describeRemoved, cleanupDay } from "../../../src/modules/system/data-cleanup/dataCleanup.js";

const CONFIG: DataCleanupConfig = { hour: 4, giveawaysDays: 90, pollsDays: 90, lfgDays: 30, broadcastsDays: 0 };
const AT_FOUR = Date.parse("2027-06-10T08:05:00Z");
const DAY_MS = 86_400_000;

/** Storage with `pending` rows per kind; deleteBatch takes up to `limit` of them. */
function memoryStorage(pending: Partial<Record<CleanupKind, number>> = {}) {
  const claimed = new Set<string>();
  const calls: Array<{ kind: CleanupKind; cutoff: Date; limit: number }> = [];
  const storage = {
    initialize: vi.fn(() => Promise.resolve()),
    claimDay: vi.fn((day: string) => {
      if (claimed.has(day)) return Promise.resolve(false);
      claimed.add(day);
      return Promise.resolve(true);
    }),
    deleteBatch: vi.fn((kind: CleanupKind, cutoff: Date, limit: number) => {
      calls.push({ kind, cutoff, limit });
      const left = pending[kind] ?? 0;
      const taken = Math.min(left, limit);
      pending[kind] = left - taken;
      return Promise.resolve(taken);
    }),
    finish: vi.fn(() => Promise.resolve()),
    last: vi.fn(() => Promise.resolve(null)),
    pruneRuns: vi.fn(() => Promise.resolve()),
  } satisfies DataCleanupStorage;
  return { storage, calls };
}

const log = () => ({ info: vi.fn(), warn: vi.fn() });

describe("data cleanup settings", () => {
  it("defaults to 4:00 UTC with 90, 90, 30 and 365 days", () => {
    expect(loadDataCleanupConfig({})).toEqual({ hour: 4, giveawaysDays: 90, pollsDays: 90, lfgDays: 30, broadcastsDays: 365 });
  });

  it("reads every setting, 0 keeps forever, and off turns the cleanup off", () => {
    expect(loadDataCleanupConfig({ DATA_CLEANUP_HOUR: "23", DATA_CLEANUP_GIVEAWAYS_DAYS: "0", DATA_CLEANUP_POLLS_DAYS: "7", DATA_CLEANUP_LFG_DAYS: "1", DATA_CLEANUP_BROADCASTS_DAYS: "3650" }))
      .toEqual({ hour: 23, giveawaysDays: 0, pollsDays: 7, lfgDays: 1, broadcastsDays: 3650 });
    expect(loadDataCleanupConfig({ DATA_CLEANUP_HOUR: "OFF" })).toBeNull();
  });

  it("refuses malformed values instead of guessing", () => {
    expect(() => loadDataCleanupConfig({ DATA_CLEANUP_HOUR: "24" })).toThrow("DATA_CLEANUP_HOUR");
    expect(() => loadDataCleanupConfig({ DATA_CLEANUP_HOUR: "4am" })).toThrow("DATA_CLEANUP_HOUR");
    expect(() => loadDataCleanupConfig({ DATA_CLEANUP_POLLS_DAYS: "-1" })).toThrow("DATA_CLEANUP_POLLS_DAYS");
    expect(() => loadDataCleanupConfig({ DATA_CLEANUP_LFG_DAYS: "1.5" })).toThrow("DATA_CLEANUP_LFG_DAYS");
    expect(() => loadDataCleanupConfig({ DATA_CLEANUP_BROADCASTS_DAYS: "3651" })).toThrow("DATA_CLEANUP_BROADCASTS_DAYS");
  });
});

describe("the daily cleanup", () => {
  it("does nothing outside the cleanup hour", async () => {
    const { storage } = memoryStorage();
    const tick = createDataCleanupTick({ storage, config: CONFIG, log: log(), now: () => Date.parse("2027-06-10T09:00:00Z") });
    await expect(tick()).resolves.toBeNull();
    expect(storage.claimDay).not.toHaveBeenCalled();
  });

  it("runs once a day, with each kind's own cutoff, and skips kinds kept forever", async () => {
    const { storage, calls } = memoryStorage({ giveaways: 3, polls: 0, lfg: 2, broadcasts: 9 });
    let now = AT_FOUR;
    const tick = createDataCleanupTick({ storage, config: CONFIG, log: log(), now: () => now });
    await expect(tick()).resolves.toEqual({ day: "2027-06-10", removed: { giveaways: 3, polls: 0, lfg: 2 }, failed: [] });
    expect(calls.map((call) => [call.kind, call.cutoff.getTime()])).toEqual([
      ["giveaways", AT_FOUR - 90 * DAY_MS],
      ["polls", AT_FOUR - 90 * DAY_MS],
      ["lfg", AT_FOUR - 30 * DAY_MS],
    ]);
    expect(storage.finish).toHaveBeenCalledWith("2027-06-10", { giveaways: 3, polls: 0, lfg: 2 }, null);
    now += 20 * 60_000;
    await expect(tick()).resolves.toBeNull();
    expect(storage.deleteBatch).toHaveBeenCalledTimes(3);
  });

  it("deletes in batches and stops at the nightly cap", async () => {
    const { storage, calls } = memoryStorage({ giveaways: 1_250, lfg: 50_000 });
    const tick = createDataCleanupTick({ storage, config: { ...CONFIG, pollsDays: 0 }, log: log(), now: () => AT_FOUR });
    const result = await tick();
    expect(result?.removed).toEqual({ giveaways: 1_250, lfg: 20_000 });
    expect(calls.filter((call) => call.kind === "giveaways")).toHaveLength(3);
    expect(calls.every((call) => call.limit === 500)).toBe(true);
  });

  it("keeps going when one kind fails, and records which", async () => {
    const { storage } = memoryStorage({ giveaways: 2, lfg: 1 });
    storage.deleteBatch.mockImplementationOnce(() => Promise.reject(new Error("statement timeout")));
    const logger = log();
    const tick = createDataCleanupTick({ storage, config: CONFIG, log: logger, now: () => AT_FOUR });
    await expect(tick()).resolves.toEqual({ day: "2027-06-10", removed: { giveaways: 0, polls: 0, lfg: 1 }, failed: ["giveaways"] });
    expect(storage.finish).toHaveBeenCalledWith("2027-06-10", { giveaways: 0, polls: 0, lfg: 1 }, "Failed: giveaways");
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("does not run when another process claimed the day", async () => {
    const { storage } = memoryStorage({ giveaways: 2 });
    storage.claimDay.mockResolvedValueOnce(false);
    const tick = createDataCleanupTick({ storage, config: CONFIG, log: log(), now: () => AT_FOUR });
    await expect(tick()).resolves.toBeNull();
    expect(storage.deleteBatch).not.toHaveBeenCalled();
  });

  it("writes days and summaries plainly", () => {
    expect(cleanupDay(Date.parse("2027-06-10T23:59:59Z"))).toBe("2027-06-10");
    expect(describeRemoved({ giveaways: 3, polls: 0, lfg: 2 })).toBe("3 giveaways, 2 LFG posts");
    expect(describeRemoved({})).toBe("nothing");
  });
});
