import { describe, expect, it } from "vitest";
import { DEFAULT_DONATION_URL, loadDonationPanelConfig, loadDonationThanksConfig } from "../../../src/infrastructure/config/donations.js";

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

describe("donation thank-you config", () => {
  const other = "223456789012345678";

  it("posts in DONATION_ANNOUNCE_CHANNEL_ID, else the panel channel, and is off without either or with off", () => {
    expect(loadDonationThanksConfig({})).toBeUndefined();
    expect(loadDonationThanksConfig({ DONATION_PANEL_CHANNEL_ID: channel })).toEqual({ channelId: channel, url: DEFAULT_DONATION_URL });
    expect(loadDonationThanksConfig({ DONATION_PANEL_CHANNEL_ID: channel, DONATION_ANNOUNCE_CHANNEL_ID: other })).toEqual({ channelId: other, url: DEFAULT_DONATION_URL });
    expect(loadDonationThanksConfig({ DONATION_ANNOUNCE_CHANNEL_ID: other, DONATION_URL: "https://ko-fi.com/other" })).toEqual({ channelId: other, url: "https://ko-fi.com/other" });
    expect(loadDonationThanksConfig({ DONATION_PANEL_CHANNEL_ID: channel, DONATION_ANNOUNCE_CHANNEL_ID: " OFF " })).toBeUndefined();
  });

  it("rejects a bad channel ID or donation URL", () => {
    expect(() => loadDonationThanksConfig({ DONATION_ANNOUNCE_CHANNEL_ID: "thanks" })).toThrow("DONATION_ANNOUNCE_CHANNEL_ID");
    expect(() => loadDonationThanksConfig({ DONATION_ANNOUNCE_CHANNEL_ID: other, DONATION_URL: "http://ko-fi.com/x" })).toThrow("DONATION_URL");
  });
});
