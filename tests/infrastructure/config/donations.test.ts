import { describe, expect, it } from "vitest";
import { DEFAULT_DONATION_URL, loadDonationPanelConfig } from "../../../src/infrastructure/config/donations";

const channel = "123456789012345678";

describe("donation panel config", () => {
  it("is off without a channel", () => {
    expect(loadDonationPanelConfig({})).toBeUndefined();
    expect(loadDonationPanelConfig({ DONATION_PANEL_CHANNEL_ID: "  ", DONATION_URL: "https://ko-fi.com/x" })).toBeUndefined();
  });

  it("defaults to the Ko-fi page and accepts another https page", () => {
    expect(loadDonationPanelConfig({ DONATION_PANEL_CHANNEL_ID: channel })).toEqual({ channelId: channel, url: DEFAULT_DONATION_URL });
    expect(loadDonationPanelConfig({ DONATION_PANEL_CHANNEL_ID: channel, DONATION_URL: " https://ko-fi.com/other " })).toEqual({ channelId: channel, url: "https://ko-fi.com/other" });
  });

  it("rejects a bad channel ID or a non-https, credentialed or invalid URL", () => {
    expect(() => loadDonationPanelConfig({ DONATION_PANEL_CHANNEL_ID: "general" })).toThrow("DONATION_PANEL_CHANNEL_ID");
    for (const url of ["http://ko-fi.com/x", "https://user:pass@ko-fi.com/x", "not a url", "javascript:alert(1)"]) {
      expect(() => loadDonationPanelConfig({ DONATION_PANEL_CHANNEL_ID: channel, DONATION_URL: url })).toThrow("DONATION_URL");
    }
  });
});
