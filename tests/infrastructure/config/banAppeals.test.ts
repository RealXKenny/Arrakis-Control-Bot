import { describe, expect, it } from "vitest";

import { loadBanAppealConfig } from "../../../src/infrastructure/config/banAppeals.js";

const CHANNEL = "123456789012345678";

describe("ban appeal settings (#54)", () => {
  it("is off while BAN_APPEAL_CHANNEL_ID is empty", () => {
    expect(loadBanAppealConfig({})).toBeUndefined();
    expect(loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: "  " })).toBeUndefined();
  });

  it("defaults the cooldown to 30 days", () => {
    expect(loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: CHANNEL })).toEqual({ channelId: CHANNEL, cooldownDays: 30 });
    expect(loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: CHANNEL, BAN_APPEAL_COOLDOWN_DAYS: "" })?.cooldownDays).toBe(30);
  });

  it("accepts 0 (final) up to 365 days", () => {
    expect(loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: CHANNEL, BAN_APPEAL_COOLDOWN_DAYS: "0" })?.cooldownDays).toBe(0);
    expect(loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: CHANNEL, BAN_APPEAL_COOLDOWN_DAYS: "365" })?.cooldownDays).toBe(365);
  });

  it("rejects a channel that is not an id and an out-of-range cooldown", () => {
    expect(() => loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: "#appeals" })).toThrow(/channel ID/);
    for (const days of ["-1", "366", "1.5", "soon"]) {
      expect(() => loadBanAppealConfig({ BAN_APPEAL_CHANNEL_ID: CHANNEL, BAN_APPEAL_COOLDOWN_DAYS: days })).toThrow(/BAN_APPEAL_COOLDOWN_DAYS/);
    }
  });
});
