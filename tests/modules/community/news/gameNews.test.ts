import { describe, expect, it, vi } from "vitest";

import { GameNewsService, parseNews } from "../../../../src/modules/community/news/gameNews.js";

const now = Date.parse("2026-12-23T12:00:00Z");
const item = (gid: string, hoursAgo: number) => ({ gid, title: "Hotfix **1.6**", url: "https://steam.example/news", contents: "[p]Fixes https://x.test/a{IMG}", date: (now - hoursAgo * 3_600_000) / 1000 });
const feed = { appnews: { newsitems: [item("2", 2), item("1", 5), item("0", 200), { gid: "3", title: "x", url: "javascript:alert(1)", date: 1 }] } };

describe("game news", () => {
  it("reads safe items and strips markup", () => {
    const items = parseNews(feed);
    expect(items.map((entry) => entry.id)).toEqual(["2", "1", "0"]);
    expect(items[0]).toMatchObject({ title: "Hotfix 1.6", summary: "Fixes" });
    expect(() => parseNews({})).toThrow("Invalid Steam news response");
  });

  it("posts recent announcements once, oldest first", async () => {
    const send = vi.fn().mockResolvedValue({});
    const seen = new Set<string>();
    const client = { isReady: () => true, allowedGuildIds: ["g"], channels: { fetch: () => Promise.resolve({ guildId: "g", isSendable: () => true, send }) } };
    const storage = { initialize: () => Promise.resolve(), claim: (id: string) => Promise.resolve(seen.has(id) ? false : Boolean(seen.add(id))), prune: () => Promise.resolve(0) };
    const fetcher = (() => Promise.resolve(new Response(JSON.stringify(feed)))) as typeof fetch;
    const service = new GameNewsService(client as never, storage, "1", { warn: vi.fn(), error: vi.fn() }, fetcher);
    expect(await service.run(now)).toBe(2);
    expect(await service.run(now)).toBe(0);
    expect([...seen]).toEqual(["game-news:1", "game-news:2"]);
  });
});
