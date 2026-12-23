import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readReadings, ResourceReport } from "../../../src/modules/system/ResourceReport.js";

describe("resource report", () => {
  let folder = "";
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), "resources-")); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  it("writes once an hour and carries on after a restart", async () => {
    const file = join(folder, "report.md");
    let cpu = 0;
    const source = { memory: () => ({ rss: 200 * 1_048_576, heapUsed: 100 * 1_048_576 }), cpuMicros: () => cpu, diskUsedBytes: () => Promise.resolve(null) };
    const start = Date.parse("2026-12-23T00:00:00Z");
    const report = new ResourceReport(file, source, start);
    cpu = 600_000_000;
    expect(await report.record(start + 3_600_000)).toBe(true);
    expect(await report.record(start + 3_660_000)).toBe(false);
    expect(await new ResourceReport(file, source, start + 7_200_000).record(start + 7_200_000)).toBe(true);
    const text = await readFile(file, "utf8");
    expect(readReadings(text)).toHaveLength(2);
    expect(readReadings(text)[0]).toMatchObject({ rssMb: 200, cpuPercent: 17, diskUsedMb: null });
    expect(text).toContain("| 2026-12-23 | 200 / 200 |");
    expect(readReadings("<!-- readings not json -->")).toEqual([]);
  });
});
