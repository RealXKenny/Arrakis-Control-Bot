import { describe, expect, it } from "vitest";

import { parseMarketHistory } from "../../../src/infrastructure/http/dashboard/DashboardMarketHistoryClient.js";
import { formatSolari, priceHistoryBody, priceSparkline } from "../../../src/modules/market/priceHistoryCard.js";

const ORIGIN = "https://dashboard.example.com";
const hour = (index: number, lowest: string) => ({ at: Date.parse("2026-12-08T00:00:00Z") + index * 3_600_000, lowest });

describe("market price history card", () => {
  it("formats Solari exactly with separators, beyond float precision", () => {
    expect(formatSolari("1234567")).toBe("1,234,567");
    expect(formatSolari("90071992547409921")).toBe("90,071,992,547,409,921");
    expect(formatSolari("95")).toBe("95");
  });

  it("draws hourly lows from lowest to highest bar and folds extra hours into their lowest", () => {
    expect(priceSparkline([hour(0, "100"), hour(1, "200")])).toBe("▁█");
    expect(priceSparkline([hour(0, "5"), hour(1, "5"), hour(2, "5")])).toBe("▄▄▄");
    expect(priceSparkline([hour(0, "1")])).toBe("");
    const many = Array.from({ length: 120 }, (_, index) => hour(index, index === 61 ? "1" : "500"));
    const line = priceSparkline(many, 30);
    expect(line).toHaveLength(30);
    expect(line).toContain("▁");
  });

  it("writes the ok answer with the price now, five-day range, change, chart and planner link", () => {
    const reading = parseMarketHistory({
      ok: true,
      apiVersion: "1",
      status: "ok",
      item: { templateId: "SpiceMelange", name: "Spice *Melange*", grade: 3, lowestPrice: "1180", listings: "4", units: "9500" },
      others: [{ name: "Spice Residue", grade: null }],
      hours: [{ at: "2026-12-08T17:00:00.000Z", lowest: "1000" }, { at: "2026-12-08T18:00:00.000Z", lowest: "1180" }],
      summary: { low: "1000", high: "1180", first: "1000", last: "1180", changePercent: 18 },
      url: `${ORIGIN}/market/planner?templateId=SpiceMelange`,
    }, ORIGIN);
    const body = priceHistoryBody(reading);
    expect(body).toContain("### Spice \\*Melange\\* (grade 3)");
    expect(body).toContain("**1,180 Solari** · 9,500 in stock");
    expect(body).toContain("low **1,000**, high **1,180**");
    expect(body).toContain("(📈 +18%)");
    expect(body).toContain("`▁█`");
    expect(body).toContain("Also matched: Spice Residue");
    expect(body).toContain(`${ORIGIN}/market/planner?templateId=SpiceMelange`);
  });

  it("says when history is still building, and answers refusals plainly", () => {
    const reading = parseMarketHistory({
      ok: true, apiVersion: "1", status: "ok",
      item: { templateId: "X", name: "X", grade: null, lowestPrice: null, listings: "0", units: "0" },
      others: [], hours: [], summary: null, url: null,
    }, ORIGIN);
    expect(priceHistoryBody(reading)).toContain("No sell orders right now");
    expect(priceHistoryBody(reading)).toContain("Not enough price history yet");
    expect(priceHistoryBody({ status: "not-found" })).toContain("No market listing matches");
    expect(priceHistoryBody({ status: "limited" })).toContain("Too many price lookups");
  });

  it("drops hostile values and keeps links on the configured dashboard", () => {
    const reading = parseMarketHistory({
      ok: true, apiVersion: "1", status: "ok",
      item: { templateId: "X", name: "X", grade: 500, lowestPrice: "-5", listings: "1e9", units: 3 },
      others: [{ name: "" }, "nope"],
      hours: [{ at: "nope", lowest: "1" }, { at: "2026-12-08T17:00:00.000Z", lowest: "1.5" }],
      summary: { low: "x" },
      url: "https://evil.example/market",
    }, ORIGIN);
    expect(reading).toEqual({
      status: "ok",
      item: { templateId: "X", name: "X", grade: null, lowestPrice: null, listings: null, units: null },
      others: [], hours: [], summary: null,
      url: `${ORIGIN}/market/planner`,
    });
    expect(() => parseMarketHistory({ apiVersion: "1", ok: true, status: "ok" }, ORIGIN)).toThrow();
  });
});
