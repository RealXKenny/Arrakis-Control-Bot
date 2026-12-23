import { describe, expect, it, vi } from "vitest";

import { PvpKillFeedService, freshKills } from "../../../src/modules/players/activity/pvpKillFeed.js";

const now = Date.parse("2026-12-20T12:00:00Z");
const reply = { recentKills: [
  { time: "2026-12-20T11:59:00Z", killer: "Paul", victim: "@everyone" },
  { time: "2026-12-20T11:00:00Z", killer: "Old", victim: "Kill" },
] };

describe("PvP kill feed (#176)", () => {
  it("keeps only recent kills and escapes names", () => {
    expect(freshKills(reply, now)).toEqual([{ time: Date.parse("2026-12-20T11:59:00Z"), killer: "Paul", victim: "\\@everyone" }]);
    expect(freshKills(null, now)).toEqual([]);
  });

  it("posts each kill once", async () => {
    const claimed = new Set<string>();
    const send = vi.fn();
    const client = { isReady: () => true, allowedGuildIds: ["1"], channels: { fetch: () => Promise.resolve({ guildId: "1", isSendable: () => true, send }) } };
    const storage = { initialize: () => Promise.resolve(), claim: (key: string) => Promise.resolve(!claimed.has(key) && Boolean(claimed.add(key))) };
    const feed = new PvpKillFeedService(client as never, { call: () => Promise.resolve(reply) }, storage as never, "2", { warn: vi.fn(), error: vi.fn() });
    expect(await feed.run(now)).toBe(1);
    expect(await feed.run(now)).toBe(0);
    expect(send).toHaveBeenCalledOnce();
  });
});
