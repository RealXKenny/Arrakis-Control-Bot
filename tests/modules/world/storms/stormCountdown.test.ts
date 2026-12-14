import { describe, expect, it } from "vitest";

import { timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline.js";
import { readStormCountdownChannelId, shortDuration, stormCountdownName } from "../../../../src/modules/world/storms/stormCountdown.js";

const HOUR = 3_600_000;

describe("storm countdown channel", () => {
  it("reads an optional channel id", () => {
    expect(readStormCountdownChannelId({})).toBeNull();
    expect(readStormCountdownChannelId({ STORM_COUNTDOWN_CHANNEL_ID: "123456789012345678" })).toBe("123456789012345678");
    expect(() => readStormCountdownChannelId({ STORM_COUNTDOWN_CHANNEL_ID: "nope" })).toThrow(/valid Discord channel ID/);
  });

  it("rounds up to ten minutes and keeps names short", () => {
    expect(shortDuration(2 * 24 * HOUR + 4 * HOUR)).toBe("2d 4h");
    expect(shortDuration(3 * 24 * HOUR)).toBe("3d");
    expect(shortDuration(5 * HOUR - 1)).toBe("5h");
    expect(shortDuration(41 * 60_000)).toBe("50m");
    expect(shortDuration(1)).toBe("10m");
  });

  it("names the channel for the storm window, in the server's language", () => {
    const wipe = Date.parse("2026-12-15T10:00:00Z");
    const timeline = timelineFromWipe(wipe, "console", wipe - 30 * HOUR);
    const buildUp = timeline.buildUpAt;
    expect(stormCountdownName(timeline, buildUp - 10 * HOUR)).toBe("🌪️ Storm in 10h");
    expect(stormCountdownName(timeline, wipe - 6 * HOUR)).toBe("🌪️ Storm now, wipe in 6h");
    expect(stormCountdownName(timeline, wipe + HOUR)).toBe("🌪️ Storm: waiting for schedule");
    const after = timelineFromWipe(wipe + 7 * 24 * HOUR, "console", wipe + HOUR);
    expect(stormCountdownName(after, wipe + HOUR)).toBe("🌪️ Deep Desert reset");
    expect(stormCountdownName(timeline, buildUp - 10 * HOUR, "de")).toBe("🌪️ Sturm in 10h");
    expect(stormCountdownName(timeline, wipe - 6 * HOUR, "de")).toBe("🌪️ Sturm jetzt, Löschung in 6h");
  });
});
