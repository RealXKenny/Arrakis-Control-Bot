import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { GUIDE_TOPICS, loadGuidesConfig } from "../../../../src/infrastructure/config/guides.js";
import type { GuidePostStorage, GuideSource } from "../../../../src/infrastructure/database/guides/GuidePostRepository.js";
import { GuideForumService } from "../../../../src/modules/community/guides/GuideForumService.js";
import { GuideScout } from "../../../../src/modules/community/guides/GuideScout.js";
import { MESSAGE_LIMIT, fillGuideLinks, guideFooter, guideHash, guideMessages, loadGuides, parseGuide, splitMarkdown } from "../../../../src/modules/community/guides/guideLibrary.js";
import { GUIDE_SITES, classifyGuide, guideUrls, isLeftOut, titleFromUrl } from "../../../../src/modules/community/guides/guideSources.js";
import { articleParts, extractArticle, isOutlineStub, webGuideSlug, writeUpGuide } from "../../../../src/modules/community/guides/guideWriter.js";

const ID = "123456789012345678";
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function storage(overrides: Partial<GuidePostStorage> = {}): GuidePostStorage {
  return {
    initialize: vi.fn(), posts: vi.fn().mockResolvedValue([]), savePost: vi.fn(), deletePost: vi.fn(), knownSources: vi.fn().mockResolvedValue(new Set()),
    sourceStates: vi.fn().mockResolvedValue(new Map()), addSources: vi.fn(), queuedSources: vi.fn().mockResolvedValue([]), setSourceState: vi.fn(),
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
        // The dashboard serves the Portal at its root; /portal only redirects there.
        expect(guide.body, `${topic}/${guide.slug} links the old Portal address`).not.toMatch(/\{dashboard\}\/portal\b/);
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

  it("leaves out guides to events that are over", () => {
    const base = "https://www.method.gg/dune-awakening/";
    expect(isLeftOut(`${base}dune-awakening-scourge-event-how-to-start-it-how-to-earn-blood-marks-and-all-rewards`)).toBe(true);
    expect(isLeftOut(`${base}what-to-do-with-choam-cargo-in-dune-awakening-choam-salvage-rights`)).toBe(true);
    expect(isLeftOut(`${base}testing-station-no-136-fire-best-build-guide`)).toBe(false);
    expect(guideUrls(GUIDE_SITES[0]!, `<loc>${base}dune-awakening-scourge-event-how-to-start-it</loc>`)).toEqual([]);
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

  it("never makes a link-only outline: no AI model, no guide", async () => {
    const url = "https://www.method.gg/dune-awakening/aluminum-guide-for-everyone";
    expect(await writeUpGuide(undefined, "resources", url, extractArticle(page), "Fallback", "2026-12-06")).toBeNull();
    expect(isOutlineStub("Intro\n\n## What this guide covers\n- Video Guide\n\nRead the full guide: <https://www.method.gg/x>")).toBe(true);
    expect(isOutlineStub("## How to unlock\n1. Reach **Faction Level 5**.")).toBe(false);
  });

  it("writes a full guide part by part with the AI model, without links", async () => {
    const section = (name: string) => `## ${name}\n1. Ride to the **Eastern Shield Wall**.\n${"- Bring a **Cutteray Mk4**; each node gives **30 ore**. ".repeat(8)} https://example.com`;
    const model = { ready: true, generate: vi.fn().mockResolvedValueOnce(`# Title line\nWhere to farm aluminum.\n\n${section("Where to farm")}`).mockResolvedValue(section("Using a buggy")) };
    const long = page.replace("<h3>Using a buggy</h3><p>Faster.</p>", `<h2>Using a buggy</h2><p>${"Load the buggy with 400 ore per trip. ".repeat(70)}</p>`);
    const article = extractArticle(long);
    expect(articleParts(article).length).toBe(2);
    const url = "https://www.method.gg/dune-awakening/x-y-z-w";
    const guide = await writeUpGuide(model, "resources", url, article, "F", "2026-12-06");
    expect(guide?.title).toBe("Aluminum & You");
    expect(guide?.slug).toBe(webGuideSlug(url));
    expect(guide?.slug).toMatch(/^web-[0-9a-f]{16}$/);
    expect(guide?.sources).toEqual([url]);
    expect(guide?.body.startsWith("Where to farm aluminum.")).toBe(true);
    expect(guide?.body).toContain("## Using a buggy");
    expect(guide?.body).not.toContain("https://");
    expect(model.generate).toHaveBeenCalledTimes(2);
    expect(vi.mocked(model.generate).mock.calls[0]![0].system).toContain("**bold**");
  });

  it("posts nothing when a part comes back empty or the guide has no sections", async () => {
    const partial = { ready: true, generate: vi.fn().mockResolvedValue("Too short.") };
    expect(await writeUpGuide(partial, "resources", "https://www.method.gg/dune-awakening/x-y-z-w", extractArticle(page), "F", "2026-12-06")).toBeNull();
    const flat = { ready: true, generate: vi.fn().mockResolvedValue("Just one long paragraph about farming ore. ".repeat(30)) };
    expect(await writeUpGuide(flat, "resources", "https://www.method.gg/dune-awakening/x-y-z-w", extractArticle(page), "F", "2026-12-06")).toBeNull();
  });

  it("leaves the table of contents and video sections out of what the model reads", () => {
    const article = extractArticle(`<article><p>${"Intro text about the build. ".repeat(5)}</p><p>Quick Links:</p><ul><li>Video Guide</li><li>Weapons</li></ul><h2>Video Guide</h2><p>Watch it.</p><h2>Weapons</h2><p>${"Use the Perforator with Heavy Caliber Upgrade. ".repeat(5)}</p></article>`);
    const text = articleParts(article).join("\n");
    expect(text).not.toContain("Video Guide");
    expect(text).toContain("## Weapons");
    expect(text).toContain("Intro text");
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

  const writer = () => ({ ready: true, generate: vi.fn().mockResolvedValue(`## Steps\n1. Walk to the **Shield Wall**.\n${"- Look around for **30 seconds** before you climb. ".repeat(14)}`) });

  it("posts queued guides as full write-ups and keeps failures queued", async () => {
    const queued: GuideSource[] = [{ url: fresh, title: "A Brand New Guide", topic: "game-tips", state: "queued" }];
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh])), queuedSources: vi.fn().mockResolvedValue(queued) });
    const publishWriteUp = vi.fn().mockResolvedValue(true);
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const scout = new GuideScout(config, store, { publishWriteUp }, log, "test", writer(), fetcher as unknown as typeof fetch);
    expect(await scout.run()).toBe(1);
    expect(publishWriteUp).toHaveBeenCalledWith("game-tips", expect.objectContaining({ sources: [fresh] }));
    expect(publishWriteUp.mock.calls[0]![1].body).not.toContain("Read the full guide");
    expect(store.setSourceState).toHaveBeenCalledWith(fresh, "written");

    const failing = new GuideScout(config, storage({ queuedSources: vi.fn().mockResolvedValue(queued) }), { publishWriteUp }, log, "test", writer(), vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : "", url.endsWith("sitemap.xml") ? 200 : 503))) as unknown as typeof fetch);
    expect(await failing.run()).toBe(0);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("tried again"));
  });

  it("keeps a write-up whose post failed, so the AI model doesn't write it again", async () => {
    const queued: GuideSource[] = [{ url: fresh, title: "A Brand New Guide", topic: "guides", state: "queued" }];
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh])), queuedSources: vi.fn().mockResolvedValue(queued) });
    const model = writer();
    const publishWriteUp = vi.fn().mockRejectedValueOnce(new Error("Discord said no")).mockResolvedValue(true);
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const scout = new GuideScout(config, store, { publishWriteUp }, log, "test", model, fetcher as unknown as typeof fetch);
    expect(await scout.run()).toBe(0);
    expect(await scout.run()).toBe(1);
    expect(model.generate).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.filter(([url]) => url === fresh)).toHaveLength(1);
    expect(store.setSourceState).toHaveBeenCalledWith(fresh, "written");
  });

  it("has the AI model write one guide per check, and posts nothing without it", async () => {
    const other = "https://www.method.gg/dune-awakening/another-brand-new-guide-here";
    const queued: GuideSource[] = [{ url: fresh, title: "A", topic: "guides", state: "queued" }, { url: other, title: "B", topic: "guides", state: "queued" }];
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const model = writer();
    const publishWriteUp = vi.fn().mockResolvedValue(true);
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, fresh, other])), queuedSources: vi.fn().mockResolvedValue(queued) });
    expect(await new GuideScout(config, store, { publishWriteUp }, log, "test", model, fetcher as unknown as typeof fetch).run()).toBe(1);
    expect(model.generate).toHaveBeenCalledTimes(1);

    for (const scout of [
      new GuideScout({ ...config, ai: false }, store, { publishWriteUp: vi.fn() }, log, "test", model, fetcher as unknown as typeof fetch),
      new GuideScout(config, store, { publishWriteUp: vi.fn() }, log, "test", undefined, fetcher as unknown as typeof fetch),
    ]) expect(await scout.run()).toBe(0);
    expect(model.generate).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("needs the chatbot's AI model"));
  });

  it("skips covered and left-out pages, and gives up on a page after three empty write-ups", async () => {
    const covered = "https://www.method.gg/dune-awakening/testing-station-no-136-fire-best-build-guide";
    const over = "https://www.method.gg/dune-awakening/dune-awakening-scourge-event-how-to-start-it";
    const queued: GuideSource[] = [covered, over, fresh].map((url) => ({ url, title: "x", topic: "builds", state: "queued" }));
    const store = storage({ knownSources: vi.fn().mockResolvedValue(new Set([known, ...queued.map((source) => source.url)])), queuedSources: vi.fn().mockResolvedValue(queued) });
    const model = { ready: true, generate: vi.fn().mockResolvedValue(null) };
    const fetcher = vi.fn((url: string) => Promise.resolve(response(url.endsWith("sitemap.xml") ? sitemap : page)));
    const scout = new GuideScout(config, store, { publishWriteUp: vi.fn() }, log, "test", model, fetcher as unknown as typeof fetch);
    for (let check = 0; check < 3; check++) expect(await scout.run()).toBe(0);
    expect(store.setSourceState).toHaveBeenCalledWith(covered, "covered");
    expect(store.setSourceState).toHaveBeenCalledWith(over, "skipped");
    expect(store.setSourceState).toHaveBeenCalledWith(fresh, "skipped");
    expect(vi.mocked(store.setSourceState).mock.calls.filter(([url]) => url === fresh)).toHaveLength(1);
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
    threads: { create: vi.fn(({ message }: { message: { content: string } }) => { sent.push(message.content); return Promise.resolve(thread); }), fetch: vi.fn().mockResolvedValue(null) },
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
  it("rewrites an earlier post of the same page in place instead of posting it again", async () => {
    const { channel } = forumChannel();
    const starter = { content: "old", edit: vi.fn().mockResolvedValue({}) };
    const old = { id: "t9", name: "Old", archived: false, appliedTags: [], parent: channel, setName: vi.fn(), setAppliedTags: vi.fn(), fetchStarterMessage: vi.fn().mockResolvedValue(starter), messages: { fetch: vi.fn().mockResolvedValue(new Map()) }, send: vi.fn() };
    channel.threads.fetch.mockResolvedValue(old);
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const store = storage({ posts: vi.fn().mockResolvedValue([{ channelId: ID, slug: "web-1", threadId: "t9", contentHash: "h" }]) });
    const service = new GuideForumService(client as never, { forums: [{ topic: "guides", channelId: ID }], showSources: true, links: { channels: {} } }, store, log);
    const guide = { topic: "guides" as const, slug: "web-1", title: "Full guide", tags: ["New"], sources: ["https://www.method.gg/a"], body: "## Steps\n1. Go." };
    expect(await service.publishWriteUp("guides", guide)).toBe(true);
    expect(channel.threads.create).not.toHaveBeenCalled();
    expect(old.setName).toHaveBeenCalledWith("Full guide", expect.any(String));
    expect(starter.edit).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("1. Go.") }));
    expect(store.savePost).toHaveBeenCalledWith(expect.objectContaining({ slug: "web-1", threadId: "t9" }));
  });

  it("turns a link-only post of a page a written guide covers into that guide", async () => {
    const { channel } = forumChannel();
    const url = "https://www.method.gg/dune-awakening/testing-station-no-136-fire-best-build-guide";
    const starter = { content: "## What this guide covers\n- Video Guide\n\nRead the full guide: <x>", edit: vi.fn().mockResolvedValue({}) };
    const stub = { id: "stub", name: "Testing Station No. 136 (Fire) Best Build Guide", archived: false, appliedTags: [], parent: channel, setName: vi.fn(), setAppliedTags: vi.fn(), fetchStarterMessage: vi.fn().mockResolvedValue(starter), messages: { fetch: vi.fn().mockResolvedValue(new Map()) }, send: vi.fn() };
    channel.threads.fetch.mockResolvedValue(stub);
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const store = storage({ posts: vi.fn().mockResolvedValue([{ channelId: ID, slug: webGuideSlug(url), threadId: "stub", contentHash: "h" }]) });
    const service = new GuideForumService(client as never, { forums: [{ topic: "builds", channelId: ID }], showSources: true, links: { channels: {} } }, store, log);
    const guides = await loadGuides("builds");
    const fire = guides.find((guide) => guide.sources.some((source) => source === url))!;
    const result = await service.syncForum({ topic: "builds", channelId: ID });
    expect(result).toEqual({ created: guides.length - 1, updated: 1 });
    expect(store.deletePost).toHaveBeenCalledWith(ID, webGuideSlug(url));
    expect(store.savePost).toHaveBeenCalledWith(expect.objectContaining({ slug: fire.slug, threadId: "stub" }));
    expect(starter.edit).toHaveBeenCalledWith(expect.objectContaining({ content: expect.not.stringContaining("Read the full guide") }));
  });

  it("deletes stubs of pages covered elsewhere or left out, and queues the rest to be written in full", async () => {
    const { channel } = forumChannel();
    const coveredUrl = "https://www.method.gg/dune-awakening/testing-station-no-136-fire-best-build-guide";
    const overUrl = "https://www.method.gg/dune-awakening/dune-awakening-scourge-event-how-to-start-it";
    const stubUrl = "https://www.method.gg/dune-awakening/a-brand-new-guide-about-something";
    const fullUrl = "https://www.method.gg/dune-awakening/an-older-full-write-up-here";
    const threads: Record<string, unknown> = {};
    for (const [id, content] of [["covered", "x"], ["over", "x"], ["stub", "## What this guide covers\n- A\n\nRead the full guide: <x>"], ["full", "## Steps\n1. Go."]] as const) {
      threads[id] = { id, name: id, delete: vi.fn().mockResolvedValue(undefined), fetchStarterMessage: vi.fn().mockResolvedValue({ content }) };
    }
    channel.threads.fetch.mockImplementation((id: string) => Promise.resolve(threads[id]));
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
    const records = [["covered", coveredUrl], ["over", overUrl], ["stub", stubUrl], ["full", fullUrl]].map(([threadId, url]) => ({ channelId: ID, slug: webGuideSlug(url!), threadId: threadId!, contentHash: "h" }));
    const store = storage({ posts: vi.fn().mockResolvedValue(records), sourceStates: vi.fn().mockResolvedValue(new Map([coveredUrl, overUrl, stubUrl, fullUrl].map((url) => [url, "posted"]))) });
    const service = new GuideForumService(client as never, { forums: [{ topic: "guides", channelId: ID }, { topic: "builds", channelId: "223456789012345678" }], showSources: true, links: { channels: {} } }, store, log);
    vi.mocked(store.posts).mockImplementation((channelId: string) => Promise.resolve(channelId === ID ? records : []));
    expect(await service.replaceStubs()).toBe(3);
    expect((threads.covered as { delete: ReturnType<typeof vi.fn> }).delete).toHaveBeenCalled();
    expect((threads.over as { delete: ReturnType<typeof vi.fn> }).delete).toHaveBeenCalled();
    expect((threads.stub as { delete: ReturnType<typeof vi.fn> }).delete).not.toHaveBeenCalled();
    expect(store.setSourceState).toHaveBeenCalledWith(coveredUrl, "covered");
    expect(store.setSourceState).toHaveBeenCalledWith(overUrl, "skipped");
    expect(store.setSourceState).toHaveBeenCalledWith(stubUrl, "queued");
    expect(store.setSourceState).toHaveBeenCalledWith(fullUrl, "written");
    expect(store.deletePost).toHaveBeenCalledTimes(2);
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
