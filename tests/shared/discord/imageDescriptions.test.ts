import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { spiceMapDescription } from "../../../src/modules/world/spice/spiceMap.js";
import { populationChartDescription } from "../../../src/modules/server/status/populationChart.js";
import { serverUsageDescription } from "../../../src/modules/server/usage/serverUsageImage.js";
import type { ServerMetrics } from "../../../src/modules/server/usage/serverMetrics.js";

/**
 * #84: every image the bot posts carries a text description for screen readers. This scans the source so a new
 * picture without one fails here instead of shipping: every media gallery item and thumbnail calls `setDescription`,
 * and every attachment either gets a description or is one of the listed text files (transcripts, backups).
 */
const ROOT = join(__dirname, "..", "..", "..");
const NOT_IMAGES = new Set([
  "src/command-actions/server/backups/download-backup.ts",
  "src/modules/tickets/ticketService.ts",
  "src/modules/tickets/ticketArchive.ts",
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".ts") ? [path] : [];
  });
}

/** The builder chain after `start`, up to the end of the statement or the next builder of the same kind. */
function chainAfter(text: string, start: number, builder: string): string {
  const rest = text.slice(start, start + 500);
  const ends = [rest.indexOf(";"), rest.indexOf(`new ${builder}`)].filter((index) => index >= 0);
  return rest.slice(0, ends.length ? Math.min(...ends) : rest.length);
}

function missing(builder: string, accepted: RegExp, skip: (file: string) => boolean = () => false): string[] {
  const found: string[] = [];
  for (const path of sources(join(ROOT, "src"))) {
    const file = relative(ROOT, path).replaceAll("\\", "/");
    if (skip(file)) continue;
    const text = readFileSync(path, "utf8");
    for (const match of text.matchAll(new RegExp(`new ${builder}\\(`, "g"))) {
      const at = match.index + match[0].length;
      if (!accepted.test(chainAfter(text, at, builder))) found.push(`${file}:${text.slice(0, at).split("\n").length}`);
    }
  }
  return found;
}

describe("image descriptions (#84)", () => {
  it("gives every media gallery item and thumbnail a description", () => {
    expect(missing("MediaGalleryItemBuilder", /\.setDescription\(/)).toEqual([]);
    expect(missing("ThumbnailBuilder", /\.setDescription\(/)).toEqual([]);
  });

  it("gives every image attachment a description", () => {
    expect(missing("AttachmentBuilder", /\.setDescription\(|\bdescription\b/, (file) => NOT_IMAGES.has(file))).toEqual([]);
  });
});

describe("image descriptions carry the numbers shown", () => {
  it("describes the players-online chart with its peak, average, latest count and samples", () => {
    const at = Date.UTC(2026, 11, 15, 20);
    const text = populationChartDescription({
      generatedAt: at,
      hours: [{ at, average: 30.5, peak: 42, samples: 6 }, { at: at + 3_600_000, average: 10, peak: 12, samples: 6 }],
      busiest: [],
      latest: { at: at + 3_600_000, online: 11 },
      samples: 12,
    });
    expect(text).toContain("Peak 42 players in the hour from 2026-12-15 15:00 ET.");
    expect(text).toContain("Average 20.3 players while sampled.");
    expect(text).toContain("Latest count 11 players at 2026-12-15 16:00 ET.");
    expect(text).toContain("12 samples");
    expect(populationChartDescription({ generatedAt: 0, hours: [], busiest: [], latest: null, samples: 0 })).toContain("No player count samples");
  });

  it("describes the spice map with field counts, sizes, sectors and zones", () => {
    const text = spiceMapDescription([
      { sector: "E5", size: "large" },
      { sector: "E5", size: "small" },
      { sector: "A2", size: "medium" },
      { sector: null, size: "small" },
    ] as never);
    expect(text).toBe("Deep Desert map with 3 new spice fields marked (1 Large, 1 Medium, 1 Small). Sectors: E5 1 Large, 1 Small (PvP); A2 1 Medium (PvE). Close-up of sector E5 and its neighbours.");
  });

  it("describes the resource chart with the latest and peak of every series", () => {
    const metrics: ServerMetrics = {
      period: "hour",
      aggregation: "average",
      unavailable: false,
      graphs: [
        { title: "CPU Usage", labels: ["CPU"], colors: [], unit: "percent", points: [{ time: 1, values: [80] }, { time: 2, values: [25.5] }] },
        { title: "Network Traffic", labels: ["In", "Out"], colors: [], unit: "rate", points: [{ time: 1, values: [2048, null] }] },
      ],
    };
    expect(serverUsageDescription(metrics, "Crimson Skies")).toBe(
      "Resource usage for Crimson Skies, hour history, average per bucket, New York time. CPU Usage: CPU latest 25.5%, peak 80.0%. Network Traffic: In latest 2.0 KiB/s, peak 2.0 KiB/s; Out no samples.",
    );
    expect(serverUsageDescription({ ...metrics, unavailable: true }, "x")).toContain("Metrics are unavailable.");
  });
});
