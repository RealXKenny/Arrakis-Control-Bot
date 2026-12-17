import { describe, expect, it } from "vitest";
import type { PopulationFeed } from "../../../../src/infrastructure/http/dashboard/DashboardPopulationClient.js";
import { busiestTimeLines, chartCeiling, drawPopulationChart, nextHourStart, populationSummaryLines, renderPopulationChart, POPULATION_CHART_NAME } from "../../../../src/modules/server/status/populationChart.js";

const NOW = Date.parse("2026-12-08T20:00:00.000Z");
const feed: PopulationFeed = {
  generatedAt: NOW,
  hours: [
    { at: Date.parse("2026-12-02T21:00:00.000Z"), average: 5, peak: 6, samples: 2 },
    { at: Date.parse("2026-12-08T19:00:00.000Z"), average: 7.5, peak: 8, samples: 2 },
  ],
  busiest: [{ hour: 19, average: 7.5 }, { hour: 21, average: 5 }],
  latest: { at: Date.parse("2026-12-08T19:59:00.000Z"), online: 8 },
  samples: 4,
};

describe("players-online chart (#90)", () => {
  it("rounds the axis to whole steps", () => {
    expect([chartCeiling(0), chartCeiling(3), chartCeiling(8), chartCeiling(45), chartCeiling(120)]).toEqual([4, 4, 10, 50, 200]);
  });

  it("gives the next start of each busiest UTC hour as a Discord time", () => {
    // At 19:30 the 19:00 hour is still today's; at 20:00 21:00 is later today and 03:00 is tomorrow.
    expect(nextHourStart(19, NOW - 30 * 60_000)).toBe(Date.parse("2026-12-08T19:00:00.000Z") / 1000);
    expect(nextHourStart(21, NOW)).toBe(Date.parse("2026-12-08T21:00:00.000Z") / 1000);
    expect(nextHourStart(3, NOW)).toBe(Date.parse("2026-12-09T03:00:00.000Z") / 1000);
    expect(busiestTimeLines(feed.busiest, NOW)).toEqual([
      `**1.** <t:${Date.parse("2026-12-09T19:00:00.000Z") / 1000}:t> — about 7.5 players online`,
      `**2.** <t:${Date.parse("2026-12-08T21:00:00.000Z") / 1000}:t> — about 5 players online`,
    ]);
  });

  it("summarises the week's peak and sample-weighted average", () => {
    expect(populationSummaryLines(feed)).toEqual([
      `**Peak this week:** 8 players (<t:${Date.parse("2026-12-08T19:00:00.000Z") / 1000}:f>)`,
      "**Average while sampled:** 6.3 players",
    ]);
    expect(populationSummaryLines({ ...feed, hours: [] })).toEqual(["No player count samples in the last seven days."]);
  });

  it("draws a bar in the slot of a sampled hour and leaves unsampled hours blank", async () => {
    const canvas = drawPopulationChart(feed, NOW);
    expect([canvas.width, canvas.height]).toEqual([1200, 420]);
    const ctx = canvas.getContext("2d");
    // The plot spans 168 slots over 1,096 px from x=72; the 19:00 bar is the second-to-last slot.
    const slot = 1096 / 168;
    const pixel = (x: number) => Array.from(ctx.getImageData(Math.round(x), 340, 1, 1).data.slice(0, 3));
    expect(pixel(72 + 166 * slot + slot / 2)).toEqual([0x5b, 0x6c, 0xff]);
    expect(pixel(72 + 100 * slot + slot / 2)).not.toEqual([0x5b, 0x6c, 0xff]);
    const attachment = await renderPopulationChart(feed, NOW);
    expect(attachment.name).toBe(POPULATION_CHART_NAME);
  });
});
