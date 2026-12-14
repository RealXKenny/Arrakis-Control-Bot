import { describe, expect, it, vi } from "vitest";

import { DashboardHeartbeatClient, HeartbeatUnsupportedError } from "../../../src/infrastructure/http/dashboard/DashboardHeartbeatClient.js";
import { DashboardHeartbeat } from "../../../src/modules/system/DashboardHeartbeat.js";

const snapshot = {
  at: "2026-12-08T03:00:00.000Z",
  ready: true,
  gateway: { ready: true, pingMs: 41.6 },
  database: { configured: true, healthy: true, pools: null },
  eventLoop: { p50Ms: 1, p99Ms: 12, maxMs: 30 },
  memory: { rssMb: 310, heapUsedMb: 120 },
  archiveBuffered: null,
  openCircuits: [],
  restRateLimits: 0,
  cachedMessages: null,
};

function heartbeat(send: (body: unknown) => Promise<void>) {
  const warn = vi.fn();
  const info = vi.fn();
  const beat = new DashboardHeartbeat({ send }, {
    intervalMs: 60_000,
    snapshot: () => Promise.resolve(snapshot),
    extras: () => ({
      version: "2.0.23",
      startedAt: new Date("2026-12-08T01:00:00Z"),
      chatBridge: { configured: true, connected: false },
      music: { configured: false, connected: false },
    }),
    warn,
    info,
  });
  return { beat, warn, info };
}

describe("DashboardHeartbeat", () => {
  it("sends health flags and numbers only", async () => {
    const send = vi.fn(() => Promise.resolve());
    const { beat } = heartbeat(send);
    await beat.beat();
    expect(send).toHaveBeenCalledWith({
      version: "2.0.23",
      intervalSeconds: 60,
      startedAt: "2026-12-08T01:00:00.000Z",
      gateway: { ready: true, pingMs: 42 },
      database: { configured: true, healthy: true },
      chatBridge: { configured: true, connected: false },
      music: { configured: false, connected: false },
      eventLoopP99Ms: 12,
      memoryMb: 310,
    });
  });

  it("warns once while check-ins fail and says when they work again", async () => {
    let fail = true;
    const { beat, warn, info } = heartbeat(() => (fail ? Promise.reject(new Error("HTTP 503")) : Promise.resolve()));
    await beat.beat();
    await beat.beat();
    expect(warn).toHaveBeenCalledTimes(1);
    fail = false;
    await beat.beat();
    expect(info).toHaveBeenCalledTimes(1);
  });

  it("stops asking an older dashboard without the route", async () => {
    const { beat, warn } = heartbeat(() => Promise.reject(new HeartbeatUnsupportedError()));
    await beat.beat();
    expect(warn.mock.calls[0][0]).toContain("older than 2.0.23");
  });
});

describe("DashboardHeartbeatClient", () => {
  it("posts with the token and refuses non-HTTPS dashboards", async () => {
    const fetcher = vi.fn(() => Promise.resolve(new Response("{}", { status: 200 })));
    const client = new DashboardHeartbeatClient("https://dashboard.example", "token-token-token-token-token-token", fetcher as unknown as typeof fetch);
    await client.send({} as never);
    const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://dashboard.example/api/v1/bot/heartbeat");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-token-token-token-token-token");
    expect(() => new DashboardHeartbeatClient("http://dashboard.example", "t")).toThrow();
    fetcher.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(client.send({} as never)).rejects.toBeInstanceOf(HeartbeatUnsupportedError);
  });
});
