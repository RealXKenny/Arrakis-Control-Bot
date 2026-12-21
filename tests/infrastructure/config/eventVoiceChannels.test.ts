import { describe, expect, it } from "vitest";

import { loadEventVoiceChannelsConfig } from "../../../src/infrastructure/config/eventVoiceChannels.js";

describe("event voice channel settings (#52)", () => {
  it("is off unless EVENT_VOICE_CHANNELS is on", () => {
    expect(loadEventVoiceChannelsConfig({})).toBeUndefined();
    expect(loadEventVoiceChannelsConfig({ EVENT_VOICE_CHANNELS: "off" })).toBeUndefined();
    expect(loadEventVoiceChannelsConfig({ EVENT_VOICE_CHANNELS: "on" })).toEqual({ categoryId: undefined });
    expect(loadEventVoiceChannelsConfig({ EVENT_VOICE_CHANNELS: "true", EVENT_VOICE_CATEGORY_ID: " 800000000000000008 " })).toEqual({ categoryId: "800000000000000008" });
  });

  it("rejects an unknown switch value and a category that is not an id", () => {
    expect(() => loadEventVoiceChannelsConfig({ EVENT_VOICE_CHANNELS: "maybe" })).toThrow(/on or off/);
    expect(() => loadEventVoiceChannelsConfig({ EVENT_VOICE_CHANNELS: "on", EVENT_VOICE_CATEGORY_ID: "Events" })).toThrow(/category ID/);
  });
});
