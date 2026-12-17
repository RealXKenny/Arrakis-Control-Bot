import { describe, expect, it } from "vitest";

import { parseWatch, plannerPageUrl, type MarketWatch } from "../../../src/infrastructure/http/dashboard/DashboardMarketWatchClient.js";
import {
  marketWatchRefusalText,
  parseItemOption,
  suggestionChoices,
  suggestionValue,
  thresholdText,
  watchAddedBody,
  watchChoices,
  watchListBody,
  watchRemovedBody,
} from "../../../src/modules/market/marketWatchCard.js";

const URL = "https://dashboard.example.com/market/planner";
const spice: MarketWatch = { id: "6f1c2a4e-1b2c-4d3e-8f40-5a6b7c8d9e01", templateId: "spice_melange", name: "Spice Melange", grade: null, below: "900", above: null, cooldownMinutes: 60 };
const plast: MarketWatch = { id: "6f1c2a4e-1b2c-4d3e-8f40-5a6b7c8d9e02", templateId: "plastanium_ingot", name: "Plastanium *Ingot*", grade: 3, below: "1200", above: "2500", cooldownMinutes: 240 };

describe("/market-watch text", () => {
  it("lists watches with thresholds, cooldowns and the DM state", () => {
    const body = watchListBody({ watches: [spice, plast], limit: 20, dmAlerts: true, url: URL });
    expect(body).toContain("**Watching 2 of 20 items**");
    expect(body).toContain("• **Spice Melange** · at or below 900 Solaris · every 1 hour at most");
    // Markdown in item names is escaped so a name cannot restyle the reply.
    expect(body).toContain("• **Plastanium \\*Ingot\\*** (grade 3) · at or below 1,200 or at or above 2,500 Solaris · every 4 hours at most");
    expect(body).toContain("Price alerts are sent to you by DM");
    expect(body).toContain(`-# Your market planner: ${URL}`);
    expect(watchListBody({ watches: [spice], limit: 20, dmAlerts: false, url: URL })).toContain("Price alert DMs are turned off");
    expect(watchListBody({ watches: [], limit: 20, dmAlerts: true, url: URL })).toContain("You are not watching any market items yet.");
  });

  it("confirms adding, updating and removing", () => {
    const added = watchAddedBody({ watch: spice, updated: false, lowestPrice: "950", count: 2, limit: 20, dmAlerts: true, url: URL });
    expect(added).toContain("Now watching **Spice Melange**.");
    expect(added).toContain("**Lowest asking price now:** 950 Solaris");
    expect(added).toContain("**Watching:** 2 of 20 items");
    const updated = watchAddedBody({ watch: spice, updated: true, lowestPrice: null, count: 1, limit: 20, dmAlerts: true, url: URL });
    expect(updated).toContain("Updated your watch on **Spice Melange**.");
    expect(updated).toContain("**Lowest asking price now:** no listings");
    expect(watchRemovedBody({ removed: plast, count: 1, limit: 20, url: URL })).toContain("Stopped watching **Plastanium \\*Ingot\\*** (grade 3).");
    expect(thresholdText({ below: null, above: null })).toBe("no alert price");
  });

  it("explains every refusal and falls back to the dashboard's reason", () => {
    for (const code of ["NOT_FOUND", "NO_THRESHOLD", "INVALID_THRESHOLD", "WATCH_LIMIT", "PLANNER_CONFLICT", "RESTRICTED", "WRONG_GUILD", "RATE_LIMITED"])
      expect(marketWatchRefusalText(code, "raw"), code).not.toBe("raw");
    expect(marketWatchRefusalText("SOMETHING_NEW", "From the dashboard.")).toBe("From the dashboard.");
  });
});

describe("/market-watch autocomplete", () => {
  it("offers exchange items with their grade and price, within Discord's limits", () => {
    const choices = suggestionChoices([
      { templateId: "spice_melange", name: "Spice Melange", grade: null, lowestPrice: "950" },
      { templateId: "plastanium_ingot", name: "Plastanium Ingot", grade: 3, lowestPrice: null },
      { templateId: "x".repeat(110), name: "y".repeat(110), grade: null, lowestPrice: null },
    ]);
    expect(choices).toEqual([
      { name: "Spice Melange · from 950", value: "spice_melange" },
      { name: "Plastanium Ingot (grade 3)", value: "plastanium_ingot@3" },
    ]);
    expect(suggestionValue({ templateId: "x".repeat(110), name: "Long", grade: null, lowestPrice: null })).toBe("Long");
  });

  it("offers the member's own watches for remove, filtered by what they typed", () => {
    expect(watchChoices([spice, plast], "")).toHaveLength(2);
    expect(watchChoices([spice, plast], "plast")).toEqual([{ name: "Plastanium *Ingot* (grade 3) · at or below 1,200 or at or above 2,500", value: plast.id }]);
  });

  it("reads a picked suggestion back into item and grade; typed text and an explicit grade win", () => {
    expect(parseItemOption("plastanium_ingot@3", null)).toEqual({ item: "plastanium_ingot", grade: 3 });
    expect(parseItemOption("plastanium_ingot@3", 5)).toEqual({ item: "plastanium_ingot", grade: 5 });
    expect(parseItemOption("Spice Melange", null)).toEqual({ item: "Spice Melange", grade: null });
    expect(parseItemOption("me@home now", 2)).toEqual({ item: "me@home now", grade: 2 });
  });
});

describe("dashboard market watch answers", () => {
  it("rejects malformed watches and links only to the configured dashboard", () => {
    expect(parseWatch(spice)).toEqual(spice);
    expect(() => parseWatch({ ...spice, id: "nope" })).toThrow();
    expect(() => parseWatch({ ...spice, below: "-1" })).toThrow();
    expect(() => parseWatch({ ...spice, grade: 100 })).toThrow();
    expect(plannerPageUrl("https://evil.example.com/market/planner", "https://dashboard.example.com")).toBe(URL);
    expect(plannerPageUrl(URL, "https://dashboard.example.com")).toBe(URL);
  });
});
