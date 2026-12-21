import { describe, expect, it } from "vitest";

import { loadMonthlyRecapConfig } from "../../../src/infrastructure/config/monthlyRecap.js";

describe("monthly recap settings (#59)", () => {
  it("is off while the channel is empty", () => {
    expect(loadMonthlyRecapConfig({})).toBeNull();
    expect(loadMonthlyRecapConfig({ MONTHLY_RECAP_CHANNEL_ID: "  " })).toBeNull();
  });

  it("reads the channel id", () => {
    expect(loadMonthlyRecapConfig({ MONTHLY_RECAP_CHANNEL_ID: " 123456789012345678 " })).toEqual({ channelId: "123456789012345678" });
  });

  it("refuses a malformed channel id", () => {
    expect(() => loadMonthlyRecapConfig({ MONTHLY_RECAP_CHANNEL_ID: "general" })).toThrow("MONTHLY_RECAP_CHANNEL_ID");
  });
});
