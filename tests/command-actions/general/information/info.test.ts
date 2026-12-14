import { afterEach, describe, expect, it, vi } from "vitest";

import { groupedAction } from "../../../../src/command-actions/general/information/info.js";

function interaction(reply: ReturnType<typeof vi.fn>) {
  return {
    user: { tag: "member#0001" },
    client: {
      uptime: 90_000,
      ws: { ping: 42 },
      user: { username: "Arrakis Control", id: "123", createdTimestamp: 1_700_000_000_000 },
      guilds: { cache: { size: 1 } },
      users: { cache: { size: 10 } },
      channels: { cache: { size: 20 } },
      stores: { get: () => ({ size: 30 }) },
    },
    reply,
  } as never;
}

describe("/info", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("links the dashboard's Terms of Service and Privacy Policy", async () => {
    vi.stubEnv("DASHBOARD_URL", "https://dash.example.com");
    const reply = vi.fn().mockResolvedValue(undefined);
    await groupedAction.execute(interaction(reply));
    const body = JSON.stringify(reply.mock.calls[0]![0]);
    expect(body).toContain("https://dash.example.com/terms");
    expect(body).toContain("https://dash.example.com/privacy-policy");
  });

  it("leaves the legal section out without a dashboard", async () => {
    vi.stubEnv("DASHBOARD_URL", "");
    const reply = vi.fn().mockResolvedValue(undefined);
    await groupedAction.execute(interaction(reply));
    const body = JSON.stringify(reply.mock.calls[0]![0]);
    expect(body).not.toContain("Privacy Policy");
    expect(body).toContain("Requested by member#0001");
  });
});
