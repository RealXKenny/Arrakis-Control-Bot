import { Collection, type Client, type MessageCreateOptions } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadTradeRatesPanelConfig } from "../../../src/infrastructure/config/communityPanels.js";
import { InMemoryTradePriceStorage } from "../../../src/infrastructure/database/market/TradePriceRepository.js";
import { buildTradeRatesPanel, easternDays, loadTradeRatesView, parseMarketCounts, priceChange, refreshTradeRatesPanel, tradeRatesRenderKey } from "../../../src/modules/market/tradeRatesPanel.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../src/shared/discord/discordLimits.js";
import { createPanelStorage } from "../../helpers/panelStorage.js";

vi.mock("../../../src/shared/discord/imageFactory.js", () => ({
  createPanelBanner: () => ({ attachment: Buffer.from("banner"), name: "banner.png" }),
}));

const rows = Array.from({ length: 10 }, (_, index) => ({
  display_name: `Item *${index}*`, template_id: `T${index}`, quality_level: String(index % 6), lowest_price: String(1_000 + index * 250), total_stock: String(50 - index), listing_count: String(20 - index),
}));

function api(overrides: Partial<Record<string, unknown>> = {}) {
  const responses: Record<string, unknown> = {
    "/api/exchange/items": { rows, totalCount: 10, totalItems: 10 },
    "/api/exchange/stats": { totalListings: 1234, uniqueItems: 321, playerListings: 456 },
    "/api/exchange/market": { buyback: { buybackPercent: 80 } },
    ...overrides,
  };
  return { call: vi.fn((_method: string, route: string) => (responses[route] instanceof Error ? Promise.reject(responses[route]) : Promise.resolve(responses[route]))) };
}

describe("trade rates price changes", () => {
  it("shows the change in Solari with an arrow, and nothing without yesterday's price or a change", () => {
    expect(priceChange("1250", "1000")).toBe(" ▲ 250");
    expect(priceChange("1000", "12000")).toBe(" ▼ 11,000");
    expect(priceChange("1000", "1000")).toBe("");
    expect(priceChange("1000", undefined)).toBe("");
    expect(priceChange(null, "1000")).toBe("");
  });

  it("counts days in Eastern time", () => {
    expect(easternDays(Date.UTC(2026, 11, 14, 3, 0))).toEqual({ today: "2026-12-13", yesterday: "2026-12-12" });
    expect(easternDays(Date.UTC(2026, 11, 14, 6, 0))).toEqual({ today: "2026-12-14", yesterday: "2026-12-13" });
    expect(easternDays(Date.UTC(2027, 0, 1, 12, 0))).toEqual({ today: "2027-01-01", yesterday: "2026-12-31" });
  });

  it("compares each item and grade with yesterday's last reading", async () => {
    const memory = new InMemoryTradePriceStorage();
    const day1 = Date.UTC(2026, 11, 13, 18, 0);
    const first = await loadTradeRatesView(api(), memory, day1);
    expect(first.items.some((line) => /[▲▼]/.test(line))).toBe(false);
    const moved = rows.map((row, index) => ({ ...row, lowest_price: index === 0 ? "1100" : index === 1 ? "1000" : row.lowest_price }));
    const second = await loadTradeRatesView(api({ "/api/exchange/items": { rows: [...moved, { ...rows[0], template_id: "New", quality_level: "1" }], totalCount: 11, totalItems: 11 } }), memory, day1 + 24 * 3_600_000);
    expect(second.items[0]).toContain("**1,100 Solaris** ▲ 100 ·");
    expect(second.items[1]).toContain("**1,000 Solaris** ▼ 250 ·");
    expect(second.items[2]).toContain("**1,500 Solaris** ·");
  });

  it("still posts, without arrows, when the price memory fails", async () => {
    const broken = { recordAndCompare: vi.fn().mockRejectedValue(new Error("database down")) };
    const view = await loadTradeRatesView(api(), broken, Date.UTC(2026, 11, 14, 18, 0));
    expect(view.items).toHaveLength(10);
    expect(view.items.some((line) => /[▲▼]/.test(line))).toBe(false);
  });
});

describe("trade rates panel", () => {
  it("reads its channel and refresh time from the environment", () => {
    expect(loadTradeRatesPanelConfig({})).toBeUndefined();
    expect(loadTradeRatesPanelConfig({ TRADE_RATES_CHANNEL_ID: "100000000000000001" })).toEqual({ channelId: "100000000000000001", refreshMinutes: 15 });
    expect(loadTradeRatesPanelConfig({ TRADE_RATES_CHANNEL_ID: "100000000000000001", TRADE_RATES_REFRESH_MINUTES: "30" })?.refreshMinutes).toBe(30);
    expect(() => loadTradeRatesPanelConfig({ TRADE_RATES_CHANNEL_ID: "100000000000000001", TRADE_RATES_REFRESH_MINUTES: "2" })).toThrow("5 to 120");
    expect(() => loadTradeRatesPanelConfig({ TRADE_RATES_CHANNEL_ID: "#trade" })).toThrow("TRADE_RATES_CHANNEL_ID");
  });

  it("reads the most listed items, the totals and the buyback rate with Console GETs only", async () => {
    const console = api();
    const view = await loadTradeRatesView(console);
    expect(console.call).toHaveBeenCalledWith("GET", "/api/exchange/items", { query: { q: "", owner: "all", page: 0, pageSize: 10, sortColumn: "listing_count", sortDirection: "desc" } });
    expect(console.call.mock.calls.every(([method]) => method === "GET")).toBe(true);
    expect(view.counts).toEqual({ listings: 1234, items: 321, playerListings: 456 });
    expect(view.buybackPercent).toBe(80);
    expect(view.items).toHaveLength(10);
    expect(view.items[1]).toBe("**Item \\*1\\*** · Grade 1 — **1,250 Solaris** · 49 in stock · 19 listings · buyback 1,000");
  });

  it("keeps going without totals or buyback, but fails (keeping the last post) when the items cannot be read", async () => {
    const view = await loadTradeRatesView(api({ "/api/exchange/stats": new Error("down"), "/api/exchange/market": new Error("down") }));
    expect(view.counts).toBeNull();
    expect(view.buybackPercent).toBeNull();
    expect(view.items[0]).not.toContain("buyback");
    await expect(loadTradeRatesView(api({ "/api/exchange/items": new Error("down") }))).rejects.toThrow("down");
  });

  it("parses the exchange totals and ignores a disabled exchange", () => {
    expect(parseMarketCounts({ capabilities: { exchange: false }, totalListings: 1 })).toBeNull();
    expect(parseMarketCounts({ totalListings: "12", uniqueItems: 3 })).toEqual({ listings: 12, items: 3, playerListings: null });
    expect(parseMarketCounts("nope")).toBeNull();
  });

  it("renders within Discord limits, never pings, and keys only on what it shows", async () => {
    const view = await loadTradeRatesView(api());
    const payload = buildTradeRatesPanel(view, 15, Date.parse("2026-12-14T00:00:00Z"));
    const json = JSON.parse(JSON.stringify(payload.components)) as unknown;
    const text = JSON.stringify(json);
    expect(text).toContain("Current trade rates and price checks.");
    expect(text).toContain("**1,234** active listings (456 from players)");
    expect(text).toContain("80% of the lowest ask");
    expect(text).toContain("/market-history item:<name>");
    expect(text).toContain("Live trade rates · Checked every 15 minutes");
    expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 100);
    expect(countComponents(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount - 2);
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(tradeRatesRenderKey(view, 15)).toBe(tradeRatesRenderKey(structuredClone(view), 15));
    expect(tradeRatesRenderKey(view, 15)).not.toBe(tradeRatesRenderKey({ ...view, buybackPercent: 90 }, 15));
  });

  it("says when the exchange is unavailable", () => {
    const text = JSON.stringify(buildTradeRatesPanel({ available: false, reason: "Exchange disabled", counts: null, buybackPercent: null, items: [] }, 15, 0).components);
    expect(text).toContain("unavailable on this server right now. Exchange disabled");
    expect(text).not.toContain("MOST LISTED ITEMS");
  });

  it("posts once and edits only when the prices change", async () => {
    const sent: MessageCreateOptions[] = [];
    const edits: unknown[] = [];
    const stored = new Map<string, { id: string; author: { id: string }; components: unknown[]; edit: (payload: unknown) => Promise<void> }>();
    const channel = {
      id: "trade", isSendable: () => true,
      send: vi.fn((payload: MessageCreateOptions) => {
        sent.push(payload);
        const message = { id: `m${sent.length}`, author: { id: "bot" }, webhookId: null, components: JSON.parse(JSON.stringify(payload.components)) as unknown[], edit: (update: unknown) => { edits.push(update); return Promise.resolve(); } };
        stored.set(message.id, message);
        return Promise.resolve(message);
      }),
      messages: { fetch: vi.fn((options: string | { message?: string }) => {
        const id = typeof options === "string" ? options : options.message;
        if (id) return stored.has(id) ? Promise.resolve(stored.get(id)) : Promise.reject({ code: 10008 });
        return Promise.resolve(new Collection());
      }) },
    };
    let console = api();
    const client = {
      panelStorage: createPanelStorage(), user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) },
      tradeRatesPanel: { channelId: "100000000000000001", refreshMinutes: 15 },
      get duneApi() { return console; },
    } as unknown as Client;

    await refreshTradeRatesPanel(client);
    expect(sent).toHaveLength(1);
    console = api({ "/api/exchange/stats": { totalListings: 1300, uniqueItems: 321, playerListings: 456 } });
    await refreshTradeRatesPanel(client);
    expect(sent).toHaveLength(1);
    expect(edits.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(edits.at(-1))).toContain("1,300");
  });
});
