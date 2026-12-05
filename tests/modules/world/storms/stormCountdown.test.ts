import { describe, expect, it } from "vitest";

import { readStormCountdownChannelId, shortDuration, stormCountdownName } from "../../../../src/modules/world/storms/stormCountdown";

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
    const window = { start: 10 * HOUR, end: 34 * HOUR };
    expect(stormCountdownName(window, 0)).toBe("🌪️ Storm in 10h");
    expect(stormCountdownName(window, 12 * HOUR)).toBe("🌪️ Storm now, clears in 22h");
    expect(stormCountdownName(window, 40 * HOUR)).toBe("🌪️ Storm: waiting for schedule");
    expect(stormCountdownName(window, 0, "de")).not.toBe("🌪️ Storm in 10h");
    expect(stormCountdownName(window, 0, "de")).toContain("10h");
  });
});
