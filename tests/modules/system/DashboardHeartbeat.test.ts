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

describe("command counts in the check-in (#95)", () => {
  const extras = (commands?: { total: number; errors: number }) => ({
    version: "2.1.1",
    startedAt: new Date("2026-12-08T01:00:00Z"),
    chatBridge: { configured: false, connected: false },
    music: { configured: false, connected: false },
    commands,
  });

  it("counts commands and errors as running totals", async () => {
    const { CommandCounters } = await import("../../../src/modules/system/CommandCounters.js");
    const counters = new CommandCounters();
    counters.recordCommand();
    counters.recordCommand();
    counters.recordError();
    expect(counters.totals()).toEqual({ total: 2, errors: 1 });
  });

  it("sends the totals and, when an older dashboard refuses them, goes on without them", async () => {
    const { HeartbeatRejectedError } = await import("../../../src/infrastructure/http/dashboard/DashboardHeartbeatClient.js");
    const bodies: unknown[] = [];
    let refuseCommands = true;
    const send = vi.fn((body: { commands?: unknown }) => {
      bodies.push(body);
      return refuseCommands && body.commands ? Promise.reject(new HeartbeatRejectedError()) : Promise.resolve();
    });
    const info = vi.fn();
    const beat = new DashboardHeartbeat({ send }, {
      intervalMs: 60_000,
      snapshot: () => Promise.resolve(snapshot),
      extras: () => extras({ total: 12, errors: 1 }),
      warn: vi.fn(),
      info,
    });
    expect(await beat.beat()).not.toHaveProperty("commands");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ commands: { total: 12, errors: 1 } });
    expect(bodies[1]).not.toHaveProperty("commands");
    expect(info).toHaveBeenCalledTimes(1);
    // Later check-ins leave them out straight away, even if the dashboard would take them now.
    refuseCommands = false;
    await beat.beat();
    expect(bodies).toHaveLength(3);
    expect(bodies[2]).not.toHaveProperty("commands");
  });

  it("drops the reply times first, then the totals, when an older dashboard refuses them (#146)", async () => {
    const { HeartbeatRejectedError } = await import("../../../src/infrastructure/http/dashboard/DashboardHeartbeatClient.js");
    const bodies: Array<{ commands?: unknown; replies?: unknown }> = [];
    const send = vi.fn((body: { commands?: unknown; replies?: unknown }) => {
      bodies.push(body);
      return body.replies || body.commands ? Promise.reject(new HeartbeatRejectedError()) : Promise.resolve();
    });
    const replies = { windowMinutes: 60, count: 1, p50Ms: 120, p95Ms: 120, underOneSecond: 1, commands: [{ name: "help", count: 1, p50Ms: 120, p95Ms: 120, underOneSecond: 1 }] };
    const info = vi.fn();
    const beat = new DashboardHeartbeat({ send }, {
      intervalMs: 60_000,
      snapshot: () => Promise.resolve(snapshot),
      extras: () => ({ ...extras({ total: 3, errors: 0 }), replies }),
      warn: vi.fn(),
      info,
    });
    const sent = await beat.beat();
    expect(sent).not.toHaveProperty("replies");
    expect(sent).not.toHaveProperty("commands");
    expect(bodies.map((body) => [Boolean(body.replies), Boolean(body.commands)])).toEqual([[true, true], [false, true], [false, false]]);
    expect(info).toHaveBeenCalledTimes(2);
  });

  it("keeps the totals when only the reply times are refused", async () => {
    const { HeartbeatRejectedError } = await import("../../../src/infrastructure/http/dashboard/DashboardHeartbeatClient.js");
    const send = vi.fn((body: { replies?: unknown }) => (body.replies ? Promise.reject(new HeartbeatRejectedError()) : Promise.resolve()));
    const replies = { windowMinutes: 60, count: 0, p50Ms: null, p95Ms: null, underOneSecond: 0, commands: [] };
    const beat = new DashboardHeartbeat({ send }, {
      intervalMs: 60_000,
      snapshot: () => Promise.resolve(snapshot),
      extras: () => ({ ...extras({ total: 3, errors: 0 }), replies }),
      warn: vi.fn(),
      info: vi.fn(),
    });
    expect(await beat.beat()).toMatchObject({ commands: { total: 3, errors: 0 } });
    await beat.beat();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2]![0]).not.toHaveProperty("replies");
  });

  it("does not retry other refusals or a check-in without totals", async () => {
    const { HeartbeatRejectedError } = await import("../../../src/infrastructure/http/dashboard/DashboardHeartbeatClient.js");
    const send = vi.fn(() => Promise.reject(new HeartbeatRejectedError()));
    const warn = vi.fn();
    const beat = new DashboardHeartbeat({ send }, { intervalMs: 60_000, snapshot: () => Promise.resolve(snapshot), extras: () => extras(), warn, info: vi.fn() });
    expect(await beat.beat()).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
