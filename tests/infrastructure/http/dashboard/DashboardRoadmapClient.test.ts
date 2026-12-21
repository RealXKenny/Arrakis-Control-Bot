import { describe, expect, it, vi } from "vitest";

import { DashboardRoadmapClient, parseRoadmap } from "../../../../src/infrastructure/http/dashboard/DashboardRoadmapClient.js";

const entry = { title: "Live map stream", summary: "Smoother markers", status: "testing", category: "dashboard", number: 33, url: "https://github.com/RealXKenny/Arrakis-Control-Dashboard/issues/33", targetVersion: "2.0.10", updatedAt: "2026-12-02T00:00:00Z" };
const body = (entries: unknown[]) => ({ ok: true, roadmap: { entries, repositories: [] }, freshness: {}, refreshSeconds: 1200 });

describe("dashboard roadmap client", () => {
  it("keeps valid entries and drops ones with unknown stages or non-GitHub links", () => {
    expect(parseRoadmap(body([entry, { ...entry, status: "maybe" }, { ...entry, url: "https://evil.example/issues/1" }, { ...entry, url: "https://github.com/a/b/pull/1" }, null]))).toEqual([entry]);
    expect(parseRoadmap(body([{ ...entry, targetVersion: "soon", summary: 5 }]))[0]).toMatchObject({ targetVersion: null, summary: "" });
    expect(() => parseRoadmap({ ok: false })).toThrow("Invalid dashboard roadmap response");
  });
  it("only accepts an HTTPS dashboard origin", () => {
    expect(() => new DashboardRoadmapClient("http://dashboard.example")).toThrow();
    expect(() => new DashboardRoadmapClient("https://user:pw@dashboard.example")).toThrow();
    expect(new DashboardRoadmapClient("https://dashboard.example").origin).toBe("https://dashboard.example");
  });
  it("caches for five minutes and serves stale data when the dashboard fails", async () => {
    let now = 1_000_000;
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(body([entry])))).mockRejectedValue(new Error("down"));
    const client = new DashboardRoadmapClient("https://dashboard.example", () => now, fetcher as unknown as typeof fetch);
    expect((await client.getRoadmap()).entries).toHaveLength(1);
    expect(fetcher.mock.calls[0][0].toString()).toBe("https://dashboard.example/api/v2/roadmap");
    now += 60_000;
    await client.getRoadmap();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 300_000;
    expect(await client.getRoadmap()).toMatchObject({ stale: true, entries: [entry] });
    now += 86_400_000;
    await expect(client.getRoadmap()).rejects.toThrow("temporarily unavailable");
  });
  it("refuses an oversized answer", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("x".repeat(1_000_001)));
    await expect(new DashboardRoadmapClient("https://dashboard.example", Date.now, fetcher as unknown as typeof fetch).getRoadmap()).rejects.toThrow();
  });
});
