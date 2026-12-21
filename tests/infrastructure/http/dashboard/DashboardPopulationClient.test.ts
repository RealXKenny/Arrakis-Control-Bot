import { describe, expect, it } from "vitest";
import { DashboardPopulationClient, parsePopulationFeed } from "../../../../src/infrastructure/http/dashboard/DashboardPopulationClient.js";

const envelope = (population: unknown) => ({ ok: true, apiVersion: "1", generatedAt: "2026-12-08T20:00:00.000Z", population });

describe("dashboard players-online feed (#90)", () => {
  it("drops malformed hours and busiest entries instead of the whole feed", () => {
    const feed = parsePopulationFeed(envelope({
      hours: [
        { at: "2026-12-08T19:00:00.000Z", average: 7.5, peak: 8, samples: 2 },
        { at: "2026-12-08T03:00:00.000Z", average: 1, peak: 1, samples: 1 },
        { at: "nope", average: 1, peak: 1, samples: 1 },
        { at: "2026-12-08T04:00:00.000Z", average: -1, peak: 1, samples: 1 },
        { at: "2026-12-08T05:00:00.000Z", average: 1, peak: 1, samples: 0 },
      ],
      busiest: [{ hour: 19, average: 7.5 }, { hour: 24, average: 2 }, { hour: 3, average: 1 }, { hour: 4, average: 1 }],
      latest: { at: "2026-12-08T19:59:00.000Z", online: 8 },
      samples: 3,
    }));
    expect(feed?.hours.map((hour) => new Date(hour.at).toISOString())).toEqual(["2026-12-08T03:00:00.000Z", "2026-12-08T19:00:00.000Z"]);
    // At most three entries are read and the invalid hour 24 among them is dropped.
    expect(feed?.busiest).toEqual([{ hour: 19, average: 7.5 }, { hour: 3, average: 1 }]);
    expect(feed?.latest).toEqual({ at: Date.parse("2026-12-08T19:59:00.000Z"), online: 8 });
    expect(feed?.samples).toBe(3);
  });

  it("answers null without history and refuses other versions or shapes", () => {
    expect(parsePopulationFeed(envelope(null))).toBeNull();
    expect(() => parsePopulationFeed({ ok: true, apiVersion: "2", population: null })).toThrow("Invalid dashboard population response");
    expect(() => parsePopulationFeed(envelope({ hours: "no", busiest: [] }))).toThrow("Invalid dashboard population history");
  });

  it("needs an HTTPS origin and reports an older dashboard's 404", async () => {
    expect(() => new DashboardPopulationClient("http://dashboard.example.com", "token")).toThrow("HTTPS");
    const fetcher = (() => Promise.resolve(new Response("{}", { status: 404 }))) as typeof fetch;
    await expect(new DashboardPopulationClient("https://dashboard.example.com", "token", Date.now, fetcher).getPopulation()).rejects.toThrow("HTTP 404");
  });
});
