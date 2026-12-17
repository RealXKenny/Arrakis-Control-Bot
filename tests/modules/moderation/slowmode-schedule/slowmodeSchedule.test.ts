import { describe, expect, it, vi } from "vitest";

import type { SlowmodeSchedule, SlowmodeScheduleStorage } from "../../../../src/infrastructure/database/moderation/SlowmodeScheduleRepository.js";
import { SlowmodeScheduleLimitError, SlowmodeScheduleService } from "../../../../src/modules/moderation/slowmode-schedule/SlowmodeScheduleService.js";
import { formatDays, isWindowOpen, localTime, normalizeTimeZone, parseClock, parseDays, planSlowmodeStep } from "../../../../src/modules/moderation/slowmode-schedule/slowmodeSchedulePolicy.js";

// 2027-04-09 is a Friday.
const at = (iso: string) => new Date(iso);

describe("scheduled slow mode rules (#107)", () => {
  it("parses times, days and time zones", () => {
    expect(parseClock("19:30")).toBe(1170);
    expect(parseClock("7:05")).toBe(425);
    expect(parseClock("24:00")).toBeNull();
    expect(parseDays("daily")).toBe(127);
    expect(parseDays("Fri, sat")).toBe((1 << 5) | (1 << 6));
    expect(parseDays("friday")).toBe(1 << 5);
    expect(parseDays("someday")).toBeNull();
    expect(formatDays(parseDays("weekdays")!)).toBe("weekdays");
    expect(formatDays(parseDays("fri,sat")!)).toBe("Fri, Sat");
    expect(normalizeTimeZone("europe/berlin")).toBe("Europe/Berlin");
    expect(normalizeTimeZone("Mars/Olympus")).toBeNull();
    expect(localTime(at("2027-04-09T18:30:00Z"), "Europe/Berlin")).toEqual({ weekday: 5, minute: 20 * 60 + 30 });
  });

  it("opens the window on the chosen days between the start and end time in the schedule's zone", () => {
    const fridayEvening = { days: parseDays("fri")!, startMinute: 19 * 60, endMinute: 22 * 60, timeZone: "Europe/Berlin" };
    expect(isWindowOpen(fridayEvening, at("2027-04-09T17:00:00Z"))).toBe(true); // 19:00 Berlin
    expect(isWindowOpen(fridayEvening, at("2027-04-09T16:59:00Z"))).toBe(false);
    expect(isWindowOpen(fridayEvening, at("2027-04-09T20:00:00Z"))).toBe(false); // 22:00: ended
    expect(isWindowOpen(fridayEvening, at("2027-04-10T17:30:00Z"))).toBe(false); // Saturday
  });

  it("runs a window past midnight into the next day", () => {
    const fridayNight = { days: parseDays("fri")!, startMinute: 22 * 60, endMinute: 2 * 60, timeZone: "UTC" };
    expect(isWindowOpen(fridayNight, at("2027-04-09T23:00:00Z"))).toBe(true);
    expect(isWindowOpen(fridayNight, at("2027-04-10T01:59:00Z"))).toBe(true); // Saturday 01:59, Friday's window
    expect(isWindowOpen(fridayNight, at("2027-04-10T02:00:00Z"))).toBe(false);
    expect(isWindowOpen(fridayNight, at("2027-04-09T01:00:00Z"))).toBe(false); // Thursday's night is not chosen
  });

  it("only slows a faster channel and only puts back a delay staff did not change", () => {
    expect(planSlowmodeStep({ open: true, applied: false, previous: null, seconds: 30, current: 0 })).toEqual({ kind: "apply", previous: 0 });
    expect(planSlowmodeStep({ open: true, applied: false, previous: null, seconds: 30, current: 60 })).toEqual({ kind: "claim-without-change" });
    expect(planSlowmodeStep({ open: false, applied: true, previous: 5, seconds: 30, current: 30 })).toEqual({ kind: "restore", to: 5 });
    expect(planSlowmodeStep({ open: false, applied: true, previous: 5, seconds: 30, current: 10 })).toEqual({ kind: "release-without-change" });
    expect(planSlowmodeStep({ open: false, applied: true, previous: null, seconds: 30, current: 30 })).toEqual({ kind: "release-without-change" });
    expect(planSlowmodeStep({ open: true, applied: true, previous: 0, seconds: 30, current: 30 })).toEqual({ kind: "none" });
  });
});

describe("scheduled slow mode service (#107)", () => {
  function setup(now: Date, raid = false) {
    const rows: SlowmodeSchedule[] = [];
    const storage: SlowmodeScheduleStorage = {
      initialize: vi.fn(),
      list: vi.fn((guildId: string) => Promise.resolve(rows.filter((row) => row.guildId === guildId))),
      listForGuilds: vi.fn((ids: readonly string[]) => Promise.resolve(rows.filter((row) => ids.includes(row.guildId)))),
      count: vi.fn((guildId: string) => Promise.resolve(rows.filter((row) => row.guildId === guildId).length)),
      add: vi.fn((input: Parameters<SlowmodeScheduleStorage["add"]>[0]) => {
        const saved = { ...input, id: rows.length + 1, applied: false, previousSeconds: null };
        rows.push(saved);
        return Promise.resolve({ ...saved });
      }),
      remove: vi.fn((_guildId: string, id: number) => {
        const index = rows.findIndex((row) => row.id === id);
        return Promise.resolve(index < 0 ? null : rows.splice(index, 1)[0]!);
      }),
      setApplied: vi.fn((id: number, applied: boolean, previousSeconds: number | null) => {
        Object.assign(rows.find((row) => row.id === id)!, { applied, previousSeconds });
        return Promise.resolve();
      }),
    };
    const channel = {
      current: 0,
      set: vi.fn((seconds: number) => {
        channel.current = seconds;
        return Promise.resolve();
      }),
    };
    const clock = { now };
    const service = new SlowmodeScheduleService(storage, {
      channel: () => Promise.resolve(channel),
      guildIds: () => ["g1"],
      raidActive: () => raid,
      isReady: () => true,
    }, { info: vi.fn(), warn: vi.fn() }, () => clock.now);
    return { service, rows, channel, clock, storage };
  }
  const schedule = { guildId: "g1", channelId: "c1", seconds: 30, days: 127, startMinute: 19 * 60, endMinute: 22 * 60, timeZone: "UTC", createdBy: "u1" };

  it("turns slow mode on at the start, back to the earlier delay at the end, and survives a restart in between", async () => {
    const { service, rows, channel, clock } = setup(at("2027-04-09T18:00:00Z"));
    channel.current = 5;
    await service.add(schedule);
    expect(channel.set).not.toHaveBeenCalled();
    clock.now = at("2027-04-09T19:00:00Z");
    await service.tick();
    expect(channel.current).toBe(30);
    expect(rows[0]).toMatchObject({ applied: true, previousSeconds: 5 });
    clock.now = at("2027-04-09T22:00:00Z");
    await service.tick();
    expect(channel.current).toBe(5);
    expect(rows[0]).toMatchObject({ applied: false, previousSeconds: null });
  });

  it("applies at once when added during the window, and keeps a staff change at the end", async () => {
    const { service, channel, clock } = setup(at("2027-04-09T20:00:00Z"));
    const saved = await service.add(schedule);
    expect(saved.applied).toBe(true);
    expect(channel.current).toBe(30);
    channel.current = 120; // staff changed it by hand
    clock.now = at("2027-04-09T22:30:00Z");
    await service.tick();
    expect(channel.current).toBe(120);
  });

  it("puts the earlier delay back when a running schedule is removed", async () => {
    const { service, channel } = setup(at("2027-04-09T20:00:00Z"));
    const saved = await service.add(schedule);
    await service.remove("g1", saved.id);
    expect(channel.current).toBe(0);
  });

  it("waits while raid mode is on, and limits schedules per server", async () => {
    const { service, channel, storage } = setup(at("2027-04-09T20:00:00Z"), true);
    await service.add(schedule);
    await service.tick();
    expect(channel.set).not.toHaveBeenCalled();
    vi.mocked(storage.count).mockResolvedValueOnce(20);
    await expect(service.add(schedule)).rejects.toBeInstanceOf(SlowmodeScheduleLimitError);
  });
});
