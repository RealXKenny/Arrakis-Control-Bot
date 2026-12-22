import { describe, expect, it } from "vitest";

import { describeSchedule, nextScheduledWipe, readStormFallbackSchedule, resolveStormTimeline, stormStage, timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const wipe = Date.parse("2026-12-15T10:00:00Z");

describe("Coriolis storm timeline", () => {
  it("works the game's stage lengths back from the wipe", () => {
    const timeline = timelineFromWipe(wipe, "console", wipe - 2 * 24 * HOUR);
    expect(timeline.peakAt).toBe(wipe - 61 * MINUTE);
    expect(timeline.buildUpAt).toBe(timeline.peakAt - 9 * HOUR);
    expect(timeline.warningAt).toBe(timeline.buildUpAt - 6 * HOUR);
    expect(timeline.lastWipeAt).toBeNull();
  });

  it("names the stage at each moment", () => {
    const timeline = timelineFromWipe(wipe, "console", wipe - 2 * 24 * HOUR);
    expect(stormStage(timeline, timeline.warningAt - 1)).toBe("calm");
    expect(stormStage(timeline, timeline.warningAt)).toBe("warning");
    expect(stormStage(timeline, timeline.buildUpAt)).toBe("buildUp");
    expect(stormStage(timeline, timeline.peakAt)).toBe("peak");
    const next = timelineFromWipe(wipe + 7 * 24 * HOUR, "console", wipe + HOUR);
    expect(next.lastWipeAt).toBe(wipe);
    expect(stormStage(next, wipe + HOUR)).toBe("postStorm");
    expect(stormStage(timelineFromWipe(wipe + 7 * 24 * HOUR, "console", wipe + 7 * HOUR), wipe + 7 * HOUR)).toBe("calm");
  });

  it("falls back to Tuesday 10:00 UTC, or the configured schedule", () => {
    expect(new Date(nextScheduledWipe(Date.parse("2026-12-08T09:59:00Z"))).toISOString()).toBe("2026-12-08T10:00:00.000Z");
    expect(new Date(nextScheduledWipe(Date.parse("2026-12-08T10:00:00Z"))).toISOString()).toBe("2026-12-15T10:00:00.000Z");
    expect(new Date(nextScheduledWipe(Date.parse("2026-12-10T00:00:00Z"))).toISOString()).toBe("2026-12-15T10:00:00.000Z");
    expect(readStormFallbackSchedule({})).toEqual({ day: 2, hour: 10, minute: 0 });
    expect(readStormFallbackSchedule({ STORM_FALLBACK_SCHEDULE: "Tuesday 05:00" })).toEqual({ day: 2, hour: 5, minute: 0 });
    expect(readStormFallbackSchedule({ STORM_FALLBACK_SCHEDULE: "off" })).toBeNull();
    expect(() => readStormFallbackSchedule({ STORM_FALLBACK_SCHEDULE: "soon" })).toThrow("STORM_FALLBACK_SCHEDULE");
    expect(describeSchedule({ day: 2, hour: 10, minute: 0 })).toMatch(/^Tuesday [56]:00 AM ET$/);
  });

  it("prefers the Console's cycle boundary while it is still ahead", () => {
    const now = wipe - 3 * 24 * HOUR;
    expect(resolveStormTimeline(wipe + HOUR, now)).toMatchObject({ source: "console", wipeAt: wipe + HOUR });
    expect(resolveStormTimeline(now - 1, now)).toMatchObject({ source: "schedule", wipeAt: wipe });
    expect(resolveStormTimeline(null, now, null)).toBeNull();
  });
});
