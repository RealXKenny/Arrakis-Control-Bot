import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadMarketReportConfig } from "../../../src/infrastructure/config/marketReport.js";
import { MarketReportPostService, buildMarketReportPost } from "../../../src/modules/market/marketReportPosts.js";

const report = { up: [{ name: "Spice @everyone", grade: 0, from: "100", to: "125", changePercent: 25 }], down: [], url: null };
const noon = new Date("2026-12-21T13:30:00Z");

function setup(claim = true, reading = report) {
  const send = vi.fn(() => Promise.resolve());
  const getReport = vi.fn(() => Promise.resolve(reading));
  const storage = { initialize: vi.fn(), claim: vi.fn(() => Promise.resolve(claim)) };
  const client = {
    isReady: () => true,
    allowedGuildIds: ["guild"],
    channels: { fetch: vi.fn(() => Promise.resolve({ guildId: "guild", isSendable: () => true, send })) },
  } as unknown as Client;
  const service = new MarketReportPostService(client, { getReport }, storage as never, { channelId: "800000000000000001" }, { warn: vi.fn(), error: vi.fn() });
  return { service, send, getReport, storage };
}

describe("daily market report (#124)", () => {
  it("is off unless a channel is set", () => {
    expect(loadMarketReportConfig({})).toBeUndefined();
    expect(loadMarketReportConfig({ MARKET_REPORT_CHANNEL_ID: "off" })).toBeUndefined();
    expect(loadMarketReportConfig({ MARKET_REPORT_CHANNEL_ID: "800000000000000001" })).toEqual({ channelId: "800000000000000001" });
    expect(() => loadMarketReportConfig({ MARKET_REPORT_CHANNEL_ID: "#market" })).toThrow(/MARKET_REPORT_CHANNEL_ID/);
  });

  it("escapes item names", () => {
    expect(buildMarketReportPost(report)).toContain("Spice \\@everyone");
  });

  it("posts once a day, from 8 AM New York time", async () => {
    const { service, send, getReport, storage } = setup();
    expect(await service.run(new Date("2026-12-21T12:59:00Z"))).toBe(false);
    expect(getReport).not.toHaveBeenCalled();
    expect(await service.run(noon)).toBe(true);
    expect(await service.run(noon)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
    expect(storage.claim).toHaveBeenCalledWith("market-report:2026-12-21");
  });

  it("does not repeat a day another run already claimed", async () => {
    const { service, send } = setup(false);
    expect(await service.run(noon)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves a quiet day unclaimed so it can be tried again", async () => {
    const { service, storage } = setup(true, { up: [], down: [], url: null });
    expect(await service.run(noon)).toBe(false);
    expect(storage.claim).not.toHaveBeenCalled();
  });
});
