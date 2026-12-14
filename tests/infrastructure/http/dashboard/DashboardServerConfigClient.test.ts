import { describe, expect, it, vi } from "vitest";

import { DashboardServerConfigClient, parseServerConfig } from "../../../../src/infrastructure/http/dashboard/DashboardServerConfigClient.js";

const body = {
  ok: true,
  apiVersion: "1",
  fetchedAt: "2026-12-08T16:00:00.000Z",
  server: [{ id: "sandworm_enabled", label: "Sandworms", category: "World", value: "0", defaultValue: "1", changed: true }],
  gameplay: [{ id: "pvp_mode", label: "PvP mode", category: "Combat", value: "Limited", defaultValue: "Limited", changed: false }, { id: "bad id", label: "x", category: "x", value: "1", defaultValue: "1", changed: true }],
  clientGame: "[/Script/DuneSandbox.BuildingSettings]\nm_MaxNumLandclaimSegments=9",
  clientEngine: null,
};

const ok = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

describe("dashboard server settings client", () => {
  it("parses the feed and drops malformed settings", () => {
    const config = parseServerConfig(body);
    expect(config.fetchedAt).toBe(Date.parse("2026-12-08T16:00:00Z"));
    expect(config.server).toHaveLength(1);
    expect(config.gameplay?.map((setting) => setting.id)).toEqual(["pvp_mode"]);
    expect(config.clientEngine).toBeNull();
    expect(() => parseServerConfig({ ...body, apiVersion: "2" })).toThrow();
  });

  it("sends the token, caches for a minute and keeps the last good reading when the dashboard fails", async () => {
    let now = 0;
    const fetcher = vi.fn().mockResolvedValueOnce(ok(body)).mockResolvedValueOnce(new Response("", { status: 503 }));
    const client = new DashboardServerConfigClient("https://dashboard.example.com", "token", () => now, fetcher as unknown as typeof fetch);
    const first = await client.getServerConfig();
    expect(String(fetcher.mock.calls[0]![0])).toBe("https://dashboard.example.com/api/v1/bot/server-config");
    expect((fetcher.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer token" });
    await client.getServerConfig();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now = 61_000;
    expect(await client.getServerConfig()).toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("throws when the dashboard never answered", async () => {
    const client = new DashboardServerConfigClient("https://dashboard.example.com", "token", Date.now, vi.fn().mockResolvedValue(new Response("", { status: 503 })) as unknown as typeof fetch);
    await expect(client.getServerConfig()).rejects.toThrow("HTTP 503");
  });

  it("refuses a dashboard URL that is not a plain HTTPS origin", () => {
    expect(() => new DashboardServerConfigClient("http://dashboard.example.com", "token")).toThrow();
  });
});
