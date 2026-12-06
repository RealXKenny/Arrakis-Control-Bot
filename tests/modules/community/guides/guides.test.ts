import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { GUIDE_TOPICS, loadGuidesConfig } from "../../../../src/infrastructure/config/guides";
import type { GuidePostStorage, GuideSource } from "../../../../src/infrastructure/database/guides/GuidePostRepository";
import { GuideForumService } from "../../../../src/modules/community/guides/GuideForumService";
import { GuideScout } from "../../../../src/modules/community/guides/GuideScout";
import { MESSAGE_LIMIT, fillGuideLinks, guideFooter, guideHash, guideMessages, loadGuides, parseGuide, splitMarkdown } from "../../../../src/modules/community/guides/guideLibrary";
import { GUIDE_SITES, classifyGuide, guideUrls, titleFromUrl } from "../../../../src/modules/community/guides/guideSources";
import { extractArticle, outlineWriteUp, writeUpGuide } from "../../../../src/modules/community/guides/guideWriter";

const ID = "123456789012345678";
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function storage(overrides: Partial<GuidePostStorage> = {}): GuidePostStorage {
  return {
    initialize: vi.fn(), posts: vi.fn().mockResolvedValue([]), savePost: vi.fn(), knownSources: vi.fn().mockResolvedValue(new Set()),
    addSources: vi.fn(), queuedSources: vi.fn().mockResolvedValue([]), setSourceState: vi.fn(),
    ...overrides,
  };
}

describe("guide forum settings", () => {
  it("is off without any forum channel", () => {
    expect(loadGuidesConfig({})).toBeUndefined();
  });

  it("reads each forum and turns the scout on by default", () => {
    const config = loadGuidesConfig({ GUIDES_CHANNEL_ID: ID, RESOURCES_CHANNEL_ID: ` ${ID} ` });
    expect(config?.forums).toEqual([{ topic: "guides", channelId: ID }, { topic: "resources", channelId: ID }]);
    expect(config?.scout).toEqual({ intervalHours: 6, postsPerRun: 3, ai: true });
    expect(config?.showSources).toBe(true);
    expect(loadGuidesConfig({ GUIDES_CHANNEL_ID: ID, GUIDE_SOURCES: "off" })?.showSources).toBe(false);
  });

  it("turns the scout off and checks numbers", () => {
    expect(loadGuidesConfig({ BUILDS_CHANNEL_ID: ID, GUIDE_SCOUT: "off" })?.scout).toBeUndefined();
    expect(loadGuidesConfig({ BUILDS_CHANNEL_ID: ID, GUIDE_SCOUT_HOURS: "24", GUIDE_SCOUT_POSTS_PER_RUN: "5", GUIDE_SCOUT_AI: "off" })?.scout).toEqual({ intervalHours: 24, postsPerRun: 5, ai: false });
    expect(() => loadGuidesConfig({ BUILDS_CHANNEL_ID: ID, GUIDE_SCOUT_HOURS: "0" })).toThrow(/GUIDE_SCOUT_HOURS/);
    expect(() => loadGuidesConfig({ CRAFTING_CHANNEL_ID: "nope" })).toThrow(/CRAFTING_CHANNEL_ID/);
    expect(() => loadGuidesConfig({ CRAFTING_CHANNEL_ID: ID, GUIDE_SCOUT: "maybe" })).toThrow(/GUIDE_SCOUT/);
  });
});

describe("guide files", () => {
  it("parses the header and body", () => {
    const guide = parseGuide("guides", "03-my-guide.md", "---\ntitle: My guide\ntags: Quests, Hagga Basin\nsource: https://example.com/a\nsource: https://example.com/b\nupdated: 2026-12-06\n---\nBody text\n");
    expect(guide).toEqual({ topic: "guides", slug: "my-guide", title: "My guide", tags: ["Quests", "Hagga Basin"], sources: ["https://example.com/a", "https://example.com/b"], updated: "2026-12-06", body: "Body text" });
  });

  it("refuses files without a title, body or with a non-https source", () => {
    expect(() => parseGuide("guides", "a.md", "no header")).toThrow(/header/);
    expect(() => parseGuide("guides", "a.md", "---\ntags: x\n---\nbody")).toThrow(/title/);
    expect(() => parseGuide("guides", "a.md", "---\ntitle: t\n---\n")).toThrow(/empty/);
    expect(() => parseGuide("guides", "a.md", "---\ntitle: t\nsource: http://example.com\n---\nbody")).toThrow(/https/);
  });

  it("splits long guides at blank lines, before headings, within the limit", () => {
    const section = (name: string) => `## ${name}\n${"word ".repeat(150).trim()}`;
    const text = [section("One"), section("Two"), section("Three"), section("Four")].join("\n\n");
    const messages = splitMarkdown(text);
    expect(messages.length).toBeGreaterThan(1);
    for (const message of messages) {
      expect(message.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
      expect(message.startsWith("## ")).toBe(true);
    }
    expect(splitMarkdown("x".repeat(5_000)).every((message) => message.length <= MESSAGE_LIMIT)).toBe(true);
  });

  it("credits sources in a footer and changes the hash when the content changes", () => {
    const guide = { title: "T", tags: ["A"], body: "Hello", sources: ["https://www.method.gg/x"], updated: "2026-12-06" };
    expect(guideFooter(guide)).toBe("-# Sources: [method.gg](<https://www.method.gg/x>) · Updated 2026-12-06");
    expect(guideMessages(guide)).toEqual([`Hello\n\n${guideFooter(guide)}`]);
    expect(guideHash(guide)).toBe(guideHash({ ...guide }));
    expect(guideHash(guide)).not.toBe(guideHash({ ...guide, body: "Hello!" }));
    expect(guideHash(guide)).not.toBe(guideHash({ ...guide, tags: ["B"] }));
    expect(guideMessages(guide, { sources: false })).toEqual(["Hello\n\n-# Updated 2026-12-06"]);
    expect(guideHash(guide, { sources: false })).not.toBe(guideHash(guide));
  });

  it("every written guide parses and fits Discord", async () => {
    let total = 0;
    for (const { topic } of GUIDE_TOPICS) {
      const guides = await loadGuides(topic);
      expect(guides.length, topic).toBeGreaterThan(0);
      const slugs = new Set<string>();
      const tags = new Set<string>();
      for (const guide of guides) {
        expect(slugs.has(guide.slug), `${topic}/${guide.slug} is duplicated`).toBe(false);
        slugs.add(guide.slug);
        expect(guide.title.length).toBeLessThanOrEqual(100);
        // Game guides credit the sites they're based on; the how-to guides describe our own bot and dashboard.
        if (topic !== "how-to") expect(guide.sources.length, `${topic}/${guide.slug} credits no source`).toBeGreaterThan(0);
        expect(guide.tags.length).toBeLessThanOrEqual(4);
        for (const tag of guide.tags) {
          expect(tag.length).toBeLessThanOrEqual(20);
          tags.add(tag.toLowerCase());
        }
        for (const message of guideMessages(guide)) expect(message.length, `${topic}/${guide.slug}`).toBeLessThanOrEqual(2_000);
        expect(guide.body, `${topic}/${guide.slug} must not ping anyone`).not.toMatch(/@everyone|@here|<@/);
      }
      // A forum holds 20 tags: the topic tag, the guides' tags and "New" for scout posts.
      expect(tags.size + 2, topic).toBeLessThanOrEqual(20);
      total += guides.length;
    }
    expect(total).toBeGreaterThanOrEqual(50);
  });

  it("reads guides from a folder in file-name order and treats a missing folder as empty", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "guides-"));
    await mkdir(path.join(directory, "builds"));
    await writeFile(path.join(directory, "builds", "02-b.md"), "---\ntitle: B\n---\nb");
    await writeFile(path.join(directory, "builds", "01-a.md"), "---\ntitle: A\n---\na");
    await writeFile(path.join(directory, "builds", "notes.txt"), "ignored");
    expect((await loadGuides("builds", directory)).map((guide) => guide.slug)).toEqual(["a", "b"]);
    expect(await loadGuides("crafting", directory)).toEqual([]);
  });
});

describe("guide sources", () => {
  const site = GUIDE_SITES[0]!;

  it("lists guide pages from a sitemap and leaves out other pages", () => {
    const xml = [
      "https://www.method.gg/dune-awakening/where-to-find-aluminum-ore-in-dune-awakening",
      "https://www.method.gg/dune-awakening/all-weapon-swatches-in-dune-awakening",
      "https://www.method.gg/dune-awakening/database",
      "https://www.method.gg/dune-awakening/items/some-item-name-here",
      "https://www.method.gg/wow/some-other-game-guide-here",
      "https://www.method.gg/dune-awakening/where-to-find-aluminum-ore-in-dune-awakening/",
    ].map((url) => `<url><loc>${url}</loc></url>`).join("");
    expect(guideUrls(site, xml)).toEqual(["https://www.method.gg/dune-awakening/where-to-find-aluminum-ore-in-dune-awakening"]);
  });

  it("files each guide under the forum that fits it", () => {
    const base = "https://www.method.gg/dune-awakening/";
    expect(classifyGuide(`${base}where-to-find-aluminum-ore-in-dune-awakening-best-farming-route`)).toBe("resources");
    expect(classifyGuide(`${base}the-samurai-swordmaster-melee-build-dune-awakening`)).toBe("builds");
    expect(classifyGuide(`${base}how-to-power-your-base-efficiently-in-dune-awakening`)).toBe("builds");
    expect(classifyGuide(`${base}augmentations-in-dune-awakening-how-to-unlock-how-they-work-more`)).toBe("crafting");
    expect(classifyGuide(`${base}how-to-get-store-and-operate-a-buggy-in-dune-awakening`)).toBe("crafting");
    expect(classifyGuide(`${base}how-taxes-work-in-dune-awakening-and-where-to-pay`)).toBe("game-tips");
    expect(classifyGuide(`${base}deep-desert-testing-station-guide-the-furnace`)).toBe("guides");
    expect(classifyGuide(`${base}deep-desert-testing-station-guide-the-spice-silo`)).toBe("guides");
    expect(classifyGuide(`${base}dune-awakening-blood-and-ice-walkthrough-polar-cap-campaign`)).toBe("guides");
    expect(classifyGuide(`${base}dune-awakening-trials-of-aql-locations-and-rewards`)).toBe("guides");
  });

  it("makes a readable title from the address", () => {
    expect(titleFromUrl("https://www.method.gg/dune-awakening/where-to-find-aluminum-ore-in-dune-awakening-best-farming-route")).toBe("Where to Find Aluminum Ore Best Farming Route");
  });
});

const page = `<html><head><meta property="og:title" content="Aluminum &amp; You - Method"><meta name="description" content="Where to farm it."></head>
<body><nav>menu</nav><article><h2>Where to farm</h2><p>${"The Eastern Shield Wall has lots of ore. ".repeat(10)}</p><ul><li>Bring a Cutteray</li></ul><h3>Using a buggy</h3><p>Faster.</p></article></body></html>`;

describe("guide write-ups", () => {
  it("reads the article from a page", () => {
    const article = extractArticle(page);
    expect(article.title).toBe("Aluminum & You - Method");
    expect(article.description).toBe("Where to farm it.");
    expect(article.text).toContain("## Where to farm");
    expect(article.text).toContain("- Bring a Cutteray");
    expect(article.text).not.toContain("menu");
    expect(article.headings).toEqual(["Where to farm", "Using a buggy"]);
  });

  it("without the AI model posts an outline that links the guide", async () => {
    const url = "https://www.method.gg/dune-awakening/aluminum-guide-for-everyone";
    const article = extractArticle(page);
    expect(outlineWriteUp(article, url)).toContain(`Read the full guide: <${url}>`);
    const guide = await writeUpGuide(undefined, "resources", url, article, "Fallback", "2026-12-06");
    expect(guide.title).toBe("Aluminum & You");
    expect(guide.slug).toMatch(/^web-[0-9a-f]{16}$/);
    expect(guide.sources).toEqual([url]);
    expect(guide.tags).toEqual(["New"]);
  });

  it("uses the AI model's own write-up when it is ready, without links", async () => {
    const model = { ready: true, generate: vi.fn().mockResolvedValue(`# Title line\n## Where to farm\n${"Ride to the Eastern Shield Wall. ".repeat(20)} https://example.com`) };
    const guide = await writeUpGuide(model, "resources", "https://www.method.gg/dune-awakening/x-y-z-w", extractArticle(page), "F", "2026-12-06");
    expect(guide.body.startsWith("## Where to farm")).toBe(true);
    expect(guide.body).not.toContain("https://");
    expect(model.generate).toHaveBeenCalledOnce();
  });
});

function response(body: string, status = 200): Response {
  return new Response(body, { status });
}

describe("guide scout", () => {
  const known = "https://www.method.gg/dune-awakening/how-to-farm-water-in-dune-awakening-water-collection-guide";
  const fresh = "https://www.method.gg/dune-awakening/a-brand-new-guide-about-something";
  const sitemap = `<urlset><url><loc>${known}</loc></url><url><loc>${fresh}</loc></url></urlset>`;
  const config = { intervalHours: 6, postsPerRun: 3, ai: true };

  it("queues new guides and marks guides the written posts cover", async () => {
    const store = storage();
    const scout = new GuideScout(config, store, { publishWriteUp: vi.fn() }, log, "test", undefined, vi.fn().mockResolvedValue(response(sitemap)));
    expect(await scout.discover()).toBe(2);
    const added = vi.mocked(store.addSources).mock.calls[0]![0];
    expect(added.find((source) => source.url === known)?.state).toBe("covered");
    expect(added.find((source) => source.url === fresh)?.state).toBe("queued");
  });

  it("posts queued guides and keeps failures queued", async () => {
    const queued: GuideSource[] = [{ url: fresh, title: "A Brand New Guide", topic: "game-tips", state: "queued" }];
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh])), queuedSources: vi.fn().mockResolvedValue(queued) });
    const publishWriteUp = vi.fn().mockResolvedValue(true);
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const scout = new GuideScout(config, store, { publishWriteUp }, log, "test", undefined, fetcher as unknown as typeof fetch);
    expect(await scout.run()).toBe(1);
    expect(publishWriteUp).toHaveBeenCalledWith("game-tips", expect.objectContaining({ sources: [fresh] }));
    expect(store.setSourceState).toHaveBeenCalledWith(fresh, "posted");

    const failing = new GuideScout(config, storage({ queuedSources: vi.fn().mockResolvedValue(queued) }), { publishWriteUp }, log, "test", undefined, vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : "", url.endsWith("sitemap.xml") ? 200 : 503))) as unknown as typeof fetch);
    expect(await failing.run()).toBe(0);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("tried again"));
  });

  it("keeps a write-up whose post failed, so the AI model doesn't write it again", async () => {
    const queued: GuideSource[] = [{ url: fresh, title: "A Brand New Guide", topic: "guides", state: "queued" }];
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh])), queuedSources: vi.fn().mockResolvedValue(queued) });
    const model = { ready: true, generate: vi.fn().mockResolvedValue(`## Steps\n${"Walk to the Shield Wall and look around. ".repeat(20)}`) };
    const publishWriteUp = vi.fn().mockRejectedValueOnce(new Error("Discord said no")).mockResolvedValue(true);
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const scout = new GuideScout(config, store, { publishWriteUp }, log, "test", model, fetcher as unknown as typeof fetch);
    expect(await scout.run()).toBe(0);
    expect(await scout.run()).toBe(1);
    expect(model.generate).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.filter(([url]) => url === fresh)).toHaveLength(1);
    expect(store.setSourceState).toHaveBeenCalledWith(fresh, "posted");
  });

  it("has the AI model write one guide per check, and none with GUIDE_SCOUT_AI off", async () => {
    const model = { ready: true, generate: vi.fn().mockResolvedValue(null) };
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh])) });
    await new GuideScout(config, store, { publishWriteUp: vi.fn() }, log, "test", model, vi.fn().mockResolvedValue(response(sitemap))).run();
    expect(store.queuedSources).toHaveBeenCalledWith(1);

    const queued: GuideSource[] = [{ url: fresh, title: "A Brand New Guide", topic: "guides", state: "queued" }];
    const quiet = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh])), queuedSources: vi.fn().mockResolvedValue(queued) });
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const publishWriteUp = vi.fn().mockResolvedValue(true);
    expect(await new GuideScout({ ...config, ai: false }, quiet, { publishWriteUp }, log, "test", model, fetcher as unknown as typeof fetch).run()).toBe(1);
    expect(quiet.queuedSources).toHaveBeenCalledWith(3);
    expect(model.generate).not.toHaveBeenCalled();
    expect(publishWriteUp.mock.calls[0]![1].body).toContain("Read the full guide");
  });

  it("waits for the AI model to load before writing", async () => {
    const warmUp = vi.fn();
    const store = storage({ queuedSources: vi.fn().mockResolvedValue([{ url: fresh, title: "x", topic: "guides", state: "queued" }]) });
    const scout = new GuideScout(config, store, { publishWriteUp: vi.fn() }, log, "test", { ready: false, generate: vi.fn(), warmUp }, vi.fn().mockResolvedValue(response(sitemap)));
    expect(await scout.run()).toBe(0);
    expect(warmUp).toHaveBeenCalled();
    expect(store.queuedSources).not.toHaveBeenCalled();
  });

  it("never reads a site that is not a guide source", async () => {
    const fetcher = vi.fn();
    const store = storage({ queuedSources: vi.fn().mockResolvedValue([{ url: "https://evil.example/guide", title: "x", topic: "guides", state: "queued" }]) });
    const scout = new GuideScout(config, store, { publishWriteUp: vi.fn() }, log, "test", undefined, fetcher, []);
    expect(await scout.run()).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

function forumChannel() {
  const sent: string[] = [];
  const thread = { id: "t1", send: vi.fn(({ content }: { content: string }) => { sent.push(content); return Promise.resolve({}); }) };
  const channel = {
    name: "guides",
    availableTags: [] as { id: string; name: string }[],
    isThreadOnly: () => true,
    setAvailableTags: vi.fn((tags: { name: string }[]) => {
      channel.availableTags = tags.map((tag, index) => ({ id: `tag${index}`, name: tag.name }));
      return Promise.resolve(channel);
    }),
    threads: { create: vi.fn(({ message }: { message: { content: string } }) => { sent.push(message.content); return Promise.resolve(thread); }), fetch: vi.fn() },
  };
  return { channel, thread, sent };
}

describe("guide forum service", () => {
  it("syncs written guides at start but lets the scout wait before its first check", async () => {
    vi.useFakeTimers();
    try {
      const service = new GuideForumService({ user: null } as never, { forums: [], showSources: true, links: { channels: {} }, scout: { intervalHours: 6, postsPerRun: 3, ai: true } }, storage(), log);
      const run = vi.spyOn(service, "run").mockResolvedValue();
      service.start();
      expect(run).toHaveBeenCalledWith(false);
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(19 * 60_000);
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(run).toHaveBeenCalledTimes(2);
      expect(run).toHaveBeenLastCalledWith();
      await vi.advanceTimersByTimeAsync(6 * 3_600_000);
      expect(run).toHaveBeenCalledTimes(3);
      service.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("posts every written guide once, tagged, and skips guides already posted", async () => {
    const { channel } = forumChannel();
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const store = storage();
    const service = new GuideForumService(client as never, { forums: [{ topic: "builds", channelId: ID }], showSources: true, links: { channels: {} } }, store, log);
    const guides = await loadGuides("builds");
    const result = await service.syncForum({ topic: "builds", channelId: ID });
    expect(result).toEqual({ created: guides.length, updated: 0 });
    expect(channel.availableTags.map((tag) => tag.name)).toContain("Build");
    expect(channel.threads.create).toHaveBeenCalledWith(expect.objectContaining({ name: guides[0]!.title, appliedTags: expect.arrayContaining(["tag0"]) }));

    const records = vi.mocked(store.savePost).mock.calls.map(([record]) => record);
    channel.threads.create.mockClear();
    const again = new GuideForumService(client as never, { forums: [{ topic: "builds", channelId: ID }], showSources: true, links: { channels: {} } }, storage({ posts: vi.fn().mockResolvedValue(records) }), log);
    expect(await again.syncForum({ topic: "builds", channelId: ID })).toEqual({ created: 0, updated: 0 });
    expect(channel.threads.create).not.toHaveBeenCalled();
  });

  it("does not repost a changed guide whose post a moderator deleted", async () => {
    const { channel } = forumChannel();
    channel.threads.fetch.mockRejectedValue(Object.assign(new Error("Unknown Channel"), { code: 10003 }));
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const guides = await loadGuides("crafting");
    const store = storage({ posts: vi.fn().mockResolvedValue(guides.map((guide) => ({ channelId: ID, slug: guide.slug, threadId: "gone", contentHash: "old" }))) });
    const service = new GuideForumService(client as never, { forums: [{ topic: "crafting", channelId: ID }], showSources: true, links: { channels: {} } }, store, log);
    expect(await service.syncForum({ topic: "crafting", channelId: ID })).toEqual({ created: 0, updated: 0 });
    expect(channel.threads.create).not.toHaveBeenCalled();
    expect(store.savePost).toHaveBeenCalledTimes(guides.length);
  });

  it("posts a scout write-up in its topic's forum, or the guides forum when that topic has none", async () => {
    const { channel } = forumChannel();
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const service = new GuideForumService(client as never, { forums: [{ topic: "guides", channelId: ID }], showSources: true, links: { channels: {} } }, storage(), log);
    const guide = { topic: "crafting" as const, slug: "web-1", title: "New guide", tags: ["New"], sources: ["https://www.method.gg/a"], updated: "2026-12-06", body: "Body" };
    expect(await service.publishWriteUp("crafting", guide)).toBe(true);
    expect(channel.availableTags.map((tag) => tag.name)).toEqual(["Guide", "New"]);
    const posted = new GuideForumService(client as never, { forums: [{ topic: "guides", channelId: ID }], showSources: true, links: { channels: {} } }, storage({ posts: vi.fn().mockResolvedValue([{ channelId: ID, slug: "web-1", threadId: "t", contentHash: "h" }]) }), log);
    expect(await posted.publishWriteUp("crafting", guide)).toBe(false);
  });
  it("fills dashboard links and channel mentions, with plain text when they aren't set", () => {
    const guide = { title: "Open {dashboard}", body: "See [Solaris]({dashboard}/solaris) and {#TICKET_PANEL_CHANNEL_ID|the tickets channel}, or {#OTHER_CHANNEL_ID|elsewhere}." };
    expect(fillGuideLinks(guide, { dashboardUrl: "https://dash.example", channels: { TICKET_PANEL_CHANNEL_ID: ID } })).toEqual({
      title: "Open https://dash.example",
      body: `See [Solaris](<https://dash.example/solaris>) and <#${ID}>, or elsewhere.`,
    });
    expect(fillGuideLinks(guide, { channels: {} })).toEqual({ title: "Open the dashboard", body: "See Solaris and the tickets channel, or elsewhere." });
  });

  it("reads link settings from the environment and adds the how-to forum", () => {
    const config = loadGuidesConfig({ HOW_TO_CHANNEL_ID: ID, TICKET_PANEL_CHANNEL_ID: ` ${ID} `, STORM_CHANNEL_ID: "replace_me", DASHBOARD_URL: "https://dash.example/" });
    expect(config?.forums).toEqual([{ topic: "how-to", channelId: ID }]);
    expect(config?.links).toEqual({ dashboardUrl: "https://dash.example", channels: { HOW_TO_CHANNEL_ID: ID, TICKET_PANEL_CHANNEL_ID: ID } });
    expect(loadGuidesConfig({ HOW_TO_CHANNEL_ID: ID, DASHBOARD_URL: "http://dash.example" })?.links.dashboardUrl).toBeUndefined();
  });

  it("how-to guides only use placeholders that resolve, and the start post is pinned", async () => {
    const guides = await loadGuides("how-to");
    expect(guides.length).toBeGreaterThanOrEqual(15);
    expect(guides.filter((guide) => guide.pinned).map((guide) => guide.slug)).toEqual(["start-here"]);
    for (const guide of guides) {
      const plain = fillGuideLinks(guide, { channels: {} });
      expect(plain.body, guide.slug).not.toMatch(/\{dashboard\}|\{#/);
      expect(plain.body, `${guide.slug} links to the dashboard without DASHBOARD_URL`).not.toMatch(/\]\(/);
      const filled = fillGuideLinks(guide, { dashboardUrl: "https://dash.example", channels: {} });
      for (const message of guideMessages(filled)) expect(message.length, guide.slug).toBeLessThanOrEqual(2_000);
    }
  });

  it("pins a pinned guide when it is posted and never puts web write-ups in the how-to forum", async () => {
    const { channel, thread } = forumChannel();
    const pin = vi.fn().mockResolvedValue(undefined);
    Object.assign(thread, { pin });
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const service = new GuideForumService(client as never, { forums: [{ topic: "how-to", channelId: ID }], showSources: true, links: { channels: {} } }, storage(), log);
    await service.syncForum({ topic: "how-to", channelId: ID });
    expect(pin).toHaveBeenCalledTimes(1);
    expect(channel.availableTags.map((tag) => tag.name)).toContain("How-to");
    const guide = { topic: "crafting" as const, slug: "web-2", title: "New guide", tags: ["New"], sources: ["https://www.method.gg/a"], body: "Body" };
    expect(await service.publishWriteUp("crafting", guide)).toBe(false);
  });
});
