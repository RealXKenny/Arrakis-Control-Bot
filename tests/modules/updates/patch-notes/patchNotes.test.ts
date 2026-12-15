import { describe, expect, it, vi } from "vitest";

import { loadPatchNotesConfig } from "../../../../src/infrastructure/config/patchNotes.js";
import type { PatchNotesRecord, PatchNotesStorage } from "../../../../src/infrastructure/database/patch-notes/PatchNotesRepository.js";
import { FuncomPatchNotesClient, parsePost, type FuncomPatchNotesPost } from "../../../../src/infrastructure/http/funcom/FuncomPatchNotesClient.js";
import { ADDED_NOTE, PatchNotesService } from "../../../../src/modules/updates/patch-notes/PatchNotesService.js";
import { htmlToMarkdown, patchNotesHash, patchNotesMessages, patchNotesTitle, toPatchNotes, topicTags } from "../../../../src/modules/updates/patch-notes/patchNotesFormat.js";

const ID = "123456789012345678";
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const config = { channelId: ID, checkMinutes: 30, testClient: true, backfill: false };
const backfill = { ...config, backfill: true };

function article(id: string, title: string, publishedAt: string, html = `<h2 class="wp-block-heading">Highlights</h2><ul class="wp-block-list"><li>Notes for ${title}.</li></ul>`): FuncomPatchNotesPost {
  return { id, title, publishedAt, modifiedAt: publishedAt, link: `https://duneawakening.com/news/${id}/`, html };
}

function memoryStorage(initial: PatchNotesRecord[] = []): PatchNotesStorage & { rows: Map<string, PatchNotesRecord> } {
  const rows = new Map(initial.map((record) => [record.postId, record]));
  return {
    rows,
    initialize: vi.fn(),
    records: vi.fn(() => Promise.resolve([...rows.values()])),
    save: vi.fn((record: PatchNotesRecord) => {
      rows.set(record.postId, record);
      return Promise.resolve();
    }),
  };
}

function message(content: string, authorId = "bot", id = `m${Math.random()}`) {
  return { id, content, author: { id: authorId }, webhookId: null, system: false, reactions: { cache: new Map<string, unknown>() }, createdTimestamp: Date.now(), edit: vi.fn().mockResolvedValue({}), delete: vi.fn().mockResolvedValue({}) };
}

function forumThread(id: string, name: string, parent: unknown, starter: ReturnType<typeof message>, others: ReturnType<typeof message>[] = []) {
  const sent: string[] = [];
  return {
    id, name, archived: false, parent, sent,
    appliedTags: [] as string[],
    setAppliedTags: vi.fn(),
    isThread: () => true,
    setArchived: vi.fn(), setName: vi.fn(), delete: vi.fn().mockResolvedValue({}),
    fetchStarterMessage: vi.fn().mockResolvedValue(starter),
    messages: { fetch: vi.fn().mockResolvedValue(new Map(others.map((other) => [other.id, other]))) },
    send: vi.fn(({ content }: { content: string }) => {
      sent.push(content);
      return Promise.resolve({});
    }),
  };
}

function forumChannel() {
  const threads: { name: string; first: string; thread: ReturnType<typeof forumThread> }[] = [];
  const channel = {
    name: "dune-updates",
    availableTags: [] as { id: string; name: string }[],
    isThreadOnly: () => true,
    setAvailableTags: vi.fn((tags: { name: string }[]) => {
      channel.availableTags = tags.map((tag, index) => ({ id: `tag${index}`, name: tag.name }));
      return Promise.resolve(channel);
    }),
    threads: {
      create: vi.fn(({ name, message: first }: { name: string; message: { content: string } }) => {
        const thread = forumThread(`t${threads.length + 1}`, name, channel, message(first.content));
        threads.push({ name, first: first.content, thread });
        return Promise.resolve(thread);
      }),
    },
  };
  return { channel, threads };
}

function client(channel: unknown, threads: Record<string, unknown> = {}) {
  return {
    user: { id: "bot" },
    channels: { fetch: vi.fn((id: string) => (id === ID ? Promise.resolve(channel) : id in threads ? Promise.resolve(threads[id]) : Promise.reject(Object.assign(new Error("Unknown Channel"), { code: 10003 })))) },
  };
}

describe("patch notes settings", () => {
  it("is off without the channel and reads the defaults", () => {
    expect(loadPatchNotesConfig({})).toBeUndefined();
    expect(loadPatchNotesConfig({ DUNE_UPDATES_CHANNEL_ID: ID })).toEqual({ channelId: ID, checkMinutes: 30, testClient: true, backfill: true });
    expect(loadPatchNotesConfig({ DUNE_UPDATES_CHANNEL_ID: ID, PATCH_NOTES_CHECK_MINUTES: "60", PATCH_NOTES_TEST_CLIENT: "off", PATCH_NOTES_BACKFILL: "off" })).toEqual({ channelId: ID, checkMinutes: 60, testClient: false, backfill: false });
  });

  it("refuses wrong values", () => {
    expect(() => loadPatchNotesConfig({ DUNE_UPDATES_CHANNEL_ID: "dune-updates" })).toThrow(/DUNE_UPDATES_CHANNEL_ID/);
    expect(() => loadPatchNotesConfig({ DUNE_UPDATES_CHANNEL_ID: ID, PATCH_NOTES_CHECK_MINUTES: "1" })).toThrow(/5 to 1440/);
    expect(() => loadPatchNotesConfig({ DUNE_UPDATES_CHANNEL_ID: ID, PATCH_NOTES_TEST_CLIENT: "maybe" })).toThrow(/on or off/);
    expect(() => loadPatchNotesConfig({ DUNE_UPDATES_CHANNEL_ID: ID, PATCH_NOTES_BACKFILL: "sometimes" })).toThrow(/PATCH_NOTES_BACKFILL must be on or off/);
  });
});

describe("Funcom patch notes client", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

  it("finds the Patch Notes tag once and lists its articles from Funcom's site only", async () => {
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) => Promise.resolve(url.includes("/tags?")
      ? json([{ id: 77, slug: "patch-notes" }])
      : json([
        { id: 45425, date_gmt: "2026-12-01T11:40:29", modified_gmt: "2026-12-10T11:41:23", link: "https://duneawakening.com/news/blood-and-ice/", title: { rendered: "Dune: Awakening &#8211; Blood and Ice Expansion Patch Notes" }, content: { rendered: "<p>Hi</p>" } },
        { id: 1, title: { rendered: "Broken" } },
      ])));
    const source = new FuncomPatchNotesClient("test", fetcher as unknown as typeof fetch);
    const posts = await source.latest(10);
    await source.latest(5);
    expect(posts).toEqual([{ id: "45425", title: "Dune: Awakening &#8211; Blood and Ice Expansion Patch Notes", publishedAt: "2026-12-01T11:40:29Z", modifiedAt: "2026-12-10T11:41:23Z", link: "https://duneawakening.com/news/blood-and-ice/", html: "<p>Hi</p>" }]);
    const urls = fetcher.mock.calls.map(([url]) => url);
    expect(urls.filter((url) => url.includes("/tags?"))).toHaveLength(1);
    expect(urls.every((url) => url.startsWith("https://duneawakening.com/wp-json/wp/v2/"))).toBe(true);
    expect(urls[1]).toContain("tags=77");
    expect(fetcher.mock.calls[0]![1]).toEqual(expect.objectContaining({ redirect: "error" }));
  });

  it("reads every page of the history once, newest first", async () => {
    const post = (id: number, day: number) => ({ id, date_gmt: `2026-${String(day).padStart(2, "0")}-01T00:00:00`, link: `https://duneawakening.com/news/${id}/`, title: { rendered: `${id} Patch Notes` }, content: { rendered: "<p>x</p>" } });
    const pages: Record<string, unknown[]> = {
      "1": Array.from({ length: 20 }, (_, index) => post(100 - index, 12)),
      // Funcom published one while the pages were read, so the last article of page 1 shows again on page 2.
      "2": [post(81, 11), ...Array.from({ length: 4 }, (_, index) => post(70 - index, 10))],
    };
    const fetcher = vi.fn<(url: string) => Promise<Response>>((url) => {
      if (url.includes("/tags?")) return Promise.resolve(json([{ id: 77, slug: "patch-notes" }]));
      const page = new URL(url).searchParams.get("page")!;
      return Promise.resolve(new Response(JSON.stringify(pages[page] ?? []), { status: 200, headers: { "X-WP-TotalPages": "2" } }));
    });
    const posts = await new FuncomPatchNotesClient("test", fetcher as unknown as typeof fetch).all();
    expect(posts.map((item) => item.id)).toEqual([...Array.from({ length: 20 }, (_, index) => String(100 - index)), "70", "69", "68", "67"].filter((id, index, ids) => ids.indexOf(id) === index));
    expect(posts).toHaveLength(24);
    const pageUrls = fetcher.mock.calls.map(([url]) => url).filter((url) => url.includes("/posts?"));
    expect(pageUrls).toHaveLength(2);
    expect(pageUrls.every((url) => url.includes("per_page=20") && url.includes("order=desc"))).toBe(true);
  });

  it("fails clearly on a bad answer and drops links to other sites", async () => {
    const failing = new FuncomPatchNotesClient("test", vi.fn().mockResolvedValue(new Response("nope", { status: 503 })) as unknown as typeof fetch);
    await expect(failing.latest(10)).rejects.toThrow(/503/);
    expect(parsePost({ id: 5, date_gmt: "2026-01-01T00:00:00", title: { rendered: "T" }, content: { rendered: "<p>x</p>" }, link: "https://evil.example/x" })?.link).toBeNull();
  });
});

describe("patch notes formatting", () => {
  it("names the thread after the update", () => {
    expect(patchNotesTitle("Dune: Awakening &#8211; 1.5.20.0 Patch Notes")).toBe("1.5.20.0 Patch Notes");
    expect(patchNotesTitle("Public Test Client: Update 1.6.0.0 &#8211; Blood and Ice expansion")).toBe("Public Test Client: Update 1.6.0.0 – Blood and Ice expansion");
    expect(Array.from(patchNotesTitle("x".repeat(150)))).toHaveLength(100);
  });

  it("turns the article into Discord Markdown", () => {
    const html = [
      "<p class=\"wp-block-paragraph\">Hi <strong>Sleepers </strong>&amp; welcome &#8211; see <a href=\"#1602\">1.6.0.2</a> or <a href=\"https://support.example.com/a?b=1&amp;c=2\" target=\"_blank\">support</a>.</p>",
      "<h2 class=\"wp-block-heading\" id=\"Highlights\">Highlights</h2>",
      "<h3 id=\"1602\" class=\"wp-block-heading dune\"><span>1.6.0.2 Hotfix</span></h3>",
      "<ul class=\"wp-block-list\"><li>Fixed m_DefaultBuild *timers*.</li><li><strong>Vehicles</strong><ul><li>Nested <em>fix</em></li></ul></li></ul>",
      "<ol><li>First</li><li>Second</li></ol>",
      "<figure><img src=\"x.png\" alt=\"pic\"><figcaption>Caption</figcaption></figure><script>alert(1)</script><!-- note -->",
      "<p>Line one<br>Line two</p>",
    ].join("\n");
    const { markdown, sections } = htmlToMarkdown(html);
    expect(markdown).toBe([
      "Hi **Sleepers** & welcome – see 1.6.0.2 or [support](<https://support.example.com/a?b=1&c=2>).",
      "## Highlights",
      "### 1.6.0.2 Hotfix",
      "- Fixed m\\_DefaultBuild \\*timers\\*.\n- **Vehicles**\n  - Nested *fix*",
      "1. First\n2. Second",
      "Line one\nLine two",
    ].join("\n\n"));
    expect(sections).toEqual(["Highlights", "1.6.0.2 Hotfix"]);
  });

  it("splits long notes within Discord's limit and ends with a link to Funcom's article", () => {
    const html = Array.from({ length: 40 }, (_, index) => `<h3>Section ${index}</h3><ul>${"<li>A fairly long line about a fix in this section of the notes.</li>".repeat(8)}</ul>`).join("");
    const notes = toPatchNotes(article("9", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T00:00:00Z", html));
    const messages = patchNotesMessages(notes);
    expect(messages.length).toBeGreaterThan(5);
    expect(messages.every((content) => content.length <= 2_000)).toBe(true);
    expect(messages.join("\n")).toContain("Section 39");
    expect(messages.at(-1)).toContain("[Read them on duneawakening.com](<https://duneawakening.com/news/9/>)");
    expect(notes.kind).toBe("live");
    expect(toPatchNotes(article("8", "Public Test Client: Update 1.6.0.0", "2026-12-01T00:00:00Z")).kind).toBe("test-client");
    expect(patchNotesHash(notes)).not.toBe(patchNotesHash({ ...notes, body: `${notes.body}\n\nMore` }));
  });
});

describe("patch notes service", () => {
  it("waits a minute after start before the first check, then checks on its interval", async () => {
    vi.useFakeTimers();
    try {
      const service = new PatchNotesService({ user: null } as never, config, memoryStorage(), { all: vi.fn(), latest: vi.fn() }, log);
      const run = vi.spyOn(service, "run").mockResolvedValue({ posted: 0, updated: 0 });
      service.start();
      await vi.advanceTimersByTimeAsync(59_000);
      expect(run).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(run).toHaveBeenCalledTimes(2);
      service.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("posts only the newest article on its first check, then each new one once", async () => {
    const { channel, threads } = forumChannel();
    const store = memoryStorage();
    const older = article("1", "Dune: Awakening &#8211; 1.5.10.0 Patch Notes", "2026-11-01T10:00:00Z");
    const newest = article("2", "Dune: Awakening &#8211; 1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z");
    const latest = vi.fn().mockResolvedValue([newest, older]);
    const service = new PatchNotesService(client(channel) as never, config, store, { all: vi.fn(), latest }, log);

    expect(await service.check()).toEqual({ posted: 1, updated: 0 });
    expect(threads.map((thread) => thread.name)).toEqual(["1.5.20.0 Patch Notes"]);
    expect(channel.availableTags.map((tag) => tag.name)).toEqual(["Patch notes", "Test client", "Hotfix", "Update", "Chapter"]);
    expect(channel.threads.create).toHaveBeenCalledWith(expect.objectContaining({ appliedTags: ["tag0", "tag3"] }));
    expect(store.rows.get("1")?.threadId).toBeNull();

    // A restart reads the same articles: nothing is posted again.
    expect(await service.check()).toEqual({ posted: 0, updated: 0 });
    const fresh = article("3", "Public Test Client: Update 1.6.0.0", "2026-12-01T10:00:00Z");
    latest.mockResolvedValue([fresh, newest, older]);
    expect(await service.check()).toEqual({ posted: 1, updated: 0 });
    expect(threads.map((thread) => thread.name)).toEqual(["1.5.20.0 Patch Notes", "Public Test Client: Update 1.6.0.0"]);
    expect(channel.threads.create).toHaveBeenLastCalledWith(expect.objectContaining({ appliedTags: ["tag1", "tag3"] }));
  });

  it("leaves test client notes out when they are turned off", async () => {
    const { channel, threads } = forumChannel();
    const store = memoryStorage([{ channelId: ID, postId: "1", threadId: "t0", contentHash: "x", sections: [] }]);
    const test = article("4", "Public Test Client: Update 1.6.0.0", "2026-12-01T10:00:00Z");
    const service = new PatchNotesService(client(channel) as never, { ...config, testClient: false }, store, { all: vi.fn(), latest: vi.fn().mockResolvedValue([test]) }, log);
    expect(await service.check()).toEqual({ posted: 0, updated: 0 });
    expect(threads).toHaveLength(0);
    expect(store.rows.get("4")?.threadId).toBeNull();
  });

  it("edits a thread in place when Funcom adds a hotfix, and says what was added", async () => {
    const { channel } = forumChannel();
    const before = toPatchNotes(article("5", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T10:00:00Z"));
    const changed = article("5", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T10:00:00Z", "<h3>1.6.0.2 Hotfix</h3><ul><li>Fixed a crash.</li></ul><h2>Highlights</h2><ul><li>Notes.</li></ul>");
    const starter = message(patchNotesMessages(before)[0]!, "bot", "t5");
    const note = message(`${ADDED_NOTE}: **1.6.0.1 Hotfix**.`);
    const thread = forumThread("t5", "1.6.0.0 Patch Notes", channel, starter, [starter, note]);
    const store = memoryStorage([{ channelId: ID, postId: "5", threadId: "t5", contentHash: patchNotesHash(before), sections: before.sections }]);
    const service = new PatchNotesService(client(channel, { t5: thread }) as never, config, store, { all: vi.fn(), latest: vi.fn().mockResolvedValue([changed]) }, log);

    expect(await service.check()).toEqual({ posted: 0, updated: 1 });
    expect(starter.edit).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("### 1.6.0.2 Hotfix") }));
    expect(note.edit).not.toHaveBeenCalled();
    expect(note.delete).not.toHaveBeenCalled();
    expect(thread.sent).toEqual([`${ADDED_NOTE}: **1.6.0.2 Hotfix**.`]);
    expect(store.rows.get("5")?.sections).toEqual(["1.6.0.2 Hotfix", "Highlights"]);
    expect(channel.threads.create).not.toHaveBeenCalled();
  });

  it("never posts again an article whose thread a moderator deleted", async () => {
    const { channel } = forumChannel();
    const store = memoryStorage([{ channelId: ID, postId: "6", threadId: "gone", contentHash: "old", sections: ["Highlights"] }]);
    const service = new PatchNotesService(client(channel) as never, config, store, { all: vi.fn(), latest: vi.fn().mockResolvedValue([article("6", "1.5.0.0 Patch Notes", "2026-10-01T00:00:00Z")]) }, log);
    expect(await service.check()).toEqual({ posted: 0, updated: 0 });
    expect(channel.threads.create).not.toHaveBeenCalled();
    expect(store.rows.get("6")?.contentHash).not.toBe("old");
  });

  it("posts the update's name in a text channel and the full notes in a thread under it", async () => {
    const thread = forumThread("t7", "1.5.20.0 Patch Notes", { isThreadOnly: () => false }, message("unused"));
    const announcement = { startThread: vi.fn().mockResolvedValue(thread) };
    const text = { isThreadOnly: () => false, isTextBased: () => true, isThread: () => false, isDMBased: () => false, threads: {}, send: vi.fn().mockResolvedValue(announcement) };
    const store = memoryStorage();
    const service = new PatchNotesService(client(text) as never, config, store, { all: vi.fn(), latest: vi.fn().mockResolvedValue([article("7", "Dune: Awakening &#8211; 1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z")]) }, log);
    expect(await service.check()).toEqual({ posted: 1, updated: 0 });
    expect(text.send).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/^## 1\.5\.20\.0 Patch Notes\n/), allowedMentions: { parse: [] } }));
    expect(announcement.startThread).toHaveBeenCalledWith(expect.objectContaining({ name: "1.5.20.0 Patch Notes" }));
    expect(thread.sent[0]).toContain("## Highlights");
    expect(store.rows.get("7")?.threadId).toBe("t7");
  });

  it("finishes a thread that failed halfway on the next check instead of posting it twice", async () => {
    const { channel, threads } = forumChannel();
    const store = memoryStorage();
    const notes = article("8", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T10:00:00Z", Array.from({ length: 10 }, (_, index) => `<h3>Part ${index}</h3><ul>${"<li>A fix described at some length so the notes need several messages.</li>".repeat(6)}</ul>`).join(""));
    channel.threads.create.mockImplementationOnce(({ name, message: first }: { name: string; message: { content: string } }) => {
      const thread = forumThread("t8", name, channel, message(first.content, "bot", "t8"));
      thread.send.mockRejectedValueOnce(new Error("Discord hiccup"));
      threads.push({ name, first: first.content, thread });
      return Promise.resolve(thread);
    });
    const service = new PatchNotesService(client(channel, { get t8() { return threads[0]!.thread; } }) as never, config, store, { all: vi.fn(), latest: vi.fn().mockResolvedValue([notes]) }, log);
    await expect(service.check()).rejects.toThrow("Discord hiccup");
    expect(store.rows.get("8")).toEqual(expect.objectContaining({ threadId: "t8", contentHash: "partial" }));
    expect(await service.check()).toEqual({ posted: 0, updated: 1 });
    expect(channel.threads.create).toHaveBeenCalledTimes(1);
    expect(threads[0]!.thread.sent.length).toBe(patchNotesMessages(toPatchNotes(notes)).length - 1);
  });

  it("posts every past update oldest first on a fresh channel, then only checks the newest", async () => {
    const { channel, threads } = forumChannel();
    const store = memoryStorage();
    const history = [
      article("3", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T10:00:00Z"),
      article("2", "Public Test Client: Update 1.5.20.0", "2026-11-10T10:00:00Z"),
      article("1", "Dune: Awakening &#8211; 1.5.10.0 Patch Notes", "2026-11-01T10:00:00Z"),
    ];
    const all = vi.fn().mockResolvedValue(history);
    const latest = vi.fn().mockResolvedValue(history);
    const service = new PatchNotesService(client(channel) as never, backfill, store, { all, latest }, log, 0);

    expect(await service.check()).toEqual({ posted: 3, updated: 0 });
    expect(threads.map((thread) => thread.name)).toEqual(["1.5.10.0 Patch Notes", "Public Test Client: Update 1.5.20.0", "1.6.0.0 Patch Notes"]);
    expect([...store.rows.values()].every((record) => record.threadId && record.contentHash !== "partial")).toBe(true);
    // The history is read once per start; later checks read only the newest articles and post nothing twice.
    expect(await service.check()).toEqual({ posted: 0, updated: 0 });
    expect(all).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(channel.threads.create).toHaveBeenCalledTimes(3);
  });

  it("posts the updates an earlier first check skipped and moves the bot's newer thread after them", async () => {
    const { channel, threads } = forumChannel();
    const older = article("1", "Dune: Awakening &#8211; 1.5.10.0 Patch Notes", "2026-11-01T10:00:00Z");
    const middle = article("2", "Dune: Awakening &#8211; 1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z");
    const newest = article("3", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T10:00:00Z");
    const notes = toPatchNotes(newest);
    const starter = message(patchNotesMessages(notes)[0]!, "bot", "old3");
    const oldThread = forumThread("old3", notes.title, channel, starter, [starter]);
    const store = memoryStorage([
      { channelId: ID, postId: "1", threadId: null, contentHash: "seen", sections: [] },
      { channelId: ID, postId: "2", threadId: null, contentHash: "seen", sections: [] },
      { channelId: ID, postId: "3", threadId: "old3", contentHash: patchNotesHash(notes), sections: notes.sections },
    ]);
    const service = new PatchNotesService(client(channel, { old3: oldThread }) as never, backfill, store, { all: vi.fn().mockResolvedValue([newest, middle, older]), latest: vi.fn() }, log, 0);

    expect(await service.check()).toEqual({ posted: 2, updated: 0 });
    expect(threads.map((thread) => thread.name)).toEqual(["1.5.10.0 Patch Notes", "1.5.20.0 Patch Notes", "1.6.0.0 Patch Notes"]);
    expect(oldThread.delete).toHaveBeenCalledTimes(1);
    expect(store.rows.get("3")?.threadId).toBe("t3");
  });

  it("keeps a newer thread where it is when members wrote in it, and never reposts a deleted one", async () => {
    const { channel, threads } = forumChannel();
    const older = article("1", "Dune: Awakening &#8211; 1.5.10.0 Patch Notes", "2026-11-01T10:00:00Z");
    const replied = article("2", "Dune: Awakening &#8211; 1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z");
    const deleted = article("3", "Dune: Awakening &#8211; 1.6.0.0 Patch Notes", "2026-12-01T10:00:00Z");
    const notes = toPatchNotes(replied);
    const starter = message(patchNotesMessages(notes)[0]!, "bot", "old2");
    const thread = forumThread("old2", notes.title, channel, starter, [starter, message("Great patch!", "member")]);
    const store = memoryStorage([
      { channelId: ID, postId: "1", threadId: null, contentHash: "seen", sections: [] },
      { channelId: ID, postId: "2", threadId: "old2", contentHash: patchNotesHash(notes), sections: notes.sections },
      { channelId: ID, postId: "3", threadId: "gone", contentHash: patchNotesHash(toPatchNotes(deleted)), sections: [] },
    ]);
    const info = vi.fn();
    const service = new PatchNotesService(client(channel, { old2: thread }) as never, backfill, store, { all: vi.fn().mockResolvedValue([deleted, replied, older]), latest: vi.fn() }, { ...log, info }, 0);

    expect(await service.check()).toEqual({ posted: 1, updated: 0 });
    expect(threads.map((created) => created.name)).toEqual(["1.5.10.0 Patch Notes"]);
    expect(thread.delete).not.toHaveBeenCalled();
    expect(store.rows.get("2")?.threadId).toBe("old2");
    expect(store.rows.get("3")?.threadId).toBe("gone");
    expect(info).toHaveBeenCalledWith(expect.stringContaining("kept 1 newer thread"));
  });

  it("waits between threads while posting the history", async () => {
    vi.useFakeTimers();
    try {
      const { channel, threads } = forumChannel();
      const history = [article("2", "1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z"), article("1", "1.5.10.0 Patch Notes", "2026-11-01T10:00:00Z")];
      const service = new PatchNotesService(client(channel) as never, backfill, memoryStorage(), { all: vi.fn().mockResolvedValue(history), latest: vi.fn() }, log);
      const check = service.check();
      await vi.advanceTimersByTimeAsync(0);
      expect(threads).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await check).toEqual({ posted: 2, updated: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("logs a failed check and keeps going", async () => {
    const warn = vi.fn();
    const service = new PatchNotesService(client({}) as never, config, memoryStorage(), { all: vi.fn(), latest: vi.fn().mockRejectedValue(new Error("offline")) }, { ...log, warn });
    expect(await service.run()).toEqual({ posted: 0, updated: 0 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("offline"));
  });
});

describe("patch notes forum tags", () => {
  it("picks Hotfix, Update and Chapter from the title", () => {
    expect(topicTags("1.5.20.0 Patch Notes")).toEqual(["Update"]);
    expect(topicTags("Hotfix 1.5.20.3")).toEqual(["Hotfix"]);
    expect(topicTags("1.5.20.3 Hot-fix Patch Notes")).toEqual(["Hotfix"]);
    expect(topicTags("Chapter 3: Blood and Ice Update")).toEqual(["Update", "Chapter"]);
    expect(topicTags("Blood and Ice Expansion Patch Notes")).toEqual(["Update"]);
    expect(topicTags("Developer letter")).toEqual([]);
  });

  it("adds missing tags to older threads once per start and keeps tags staff added", async () => {
    const { channel } = forumChannel();
    const store = memoryStorage([
      { channelId: ID, postId: "1", threadId: "old1", contentHash: patchNotesHash(toPatchNotes(article("1", "Hotfix 1.5.10.1", "2026-11-01T10:00:00Z"))), sections: ["Highlights"] },
      { channelId: ID, postId: "2", threadId: "old2", contentHash: patchNotesHash(toPatchNotes(article("2", "1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z"))), sections: ["Highlights"] },
    ]);
    const old1 = forumThread("old1", "Hotfix 1.5.10.1", channel, message("x"));
    old1.appliedTags = ["staff-tag"];
    const old2 = forumThread("old2", "1.5.20.0 Patch Notes", channel, message("y"));
    const history = [article("2", "1.5.20.0 Patch Notes", "2026-11-20T10:00:00Z"), article("1", "Hotfix 1.5.10.1", "2026-11-01T10:00:00Z")];
    const all = vi.fn().mockResolvedValue(history);
    const service = new PatchNotesService(client(channel, { old1, old2 }) as never, config, store, { all, latest: vi.fn().mockResolvedValue(history.slice(0, 1)) }, log);
    await service.check();
    expect(all).toHaveBeenCalledOnce();
    expect(old1.setAppliedTags).toHaveBeenCalledWith(["staff-tag", "tag0", "tag2"], "Dune patch notes tags");
    expect(old2.setAppliedTags).toHaveBeenCalledWith(["tag0", "tag3"], "Dune patch notes tags");
    await service.check();
    expect(all).toHaveBeenCalledOnce();
    expect(old2.setAppliedTags).toHaveBeenCalledOnce();
  });
});
