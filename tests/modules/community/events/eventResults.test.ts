import { describe, expect, it, vi } from "vitest";

import type { EventResultsStorage, ResultsPost } from "../../../../src/infrastructure/database/events/EventResultsRepository.js";
import { parseEventResults, type EventResultsFeed, type EventResultsItem } from "../../../../src/infrastructure/http/dashboard/DashboardEventsClient.js";
import { EventResultsService, shownKey, type EventResultsDeps } from "../../../../src/modules/community/events/EventResultsService.js";
import { translate as translateText } from "../../../../src/shared/i18n/botPhrases.js";
import { buildResultsMessage, createPodiumImage, loadResultsChannel, placementLine, resultsText } from "../../../../src/modules/community/events/eventResults.js";

const ORIGIN = "https://dashboard.example.com";
const CHANNEL = "400000000000000001";
const item: EventResultsItem = {
  eventId: "base-race",
  title: "Base *Race*",
  endsAt: "2027-06-08T19:00:00.000Z",
  revision: "6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  updatedAt: "2027-06-08T19:30:00.000Z",
  note: "Thanks @everyone for building.",
  placements: [
    { place: 1, name: "First House", prizeSolaris: "100000", prizeItems: "A golden thumper", paid: true },
    { place: 2, name: "Second_Sietch", prizeSolaris: "50000", prizeItems: "", paid: false },
    { place: 3, name: "Third Crew", prizeSolaris: "0", prizeItems: "A title", paid: false },
  ],
  prizesPaid: "100000",
  attendance: { attended: 12, paid: 12, amountEach: "5000" },
  photos: 2,
  url: `${ORIGIN}/events/base-race/results`,
};
const wire = (entry: Record<string, unknown>): unknown => ({ ok: true, apiVersion: "1", channelId: CHANNEL, results: [entry] });

describe("event results feed parsing (#135)", () => {
  it("keeps valid entries, drops broken ones and links off the dashboard", () => {
    const feed = parseEventResults({
      ok: true,
      apiVersion: "1",
      channelId: null,
      results: [
        item,
        { ...item, eventId: "Bad Id" },
        { ...item, eventId: "dup-places", placements: [item.placements[0], item.placements[0]] },
        { ...item, eventId: "bad-prize", placements: [{ ...item.placements[0], prizeSolaris: "1.5" }] },
        { ...item, eventId: "bad-revision", revision: "1" },
        { ...item, eventId: "elsewhere", url: "https://evil.example.com/events/x/results" },
      ],
    }, ORIGIN);
    expect(feed.channelId).toBeNull();
    expect(feed.results.map((entry) => entry.eventId)).toEqual(["base-race", "elsewhere"]);
    expect(feed.results[0]).toEqual(item);
    expect(feed.results[1]!.url).toBeNull();
  });

  it("refuses a feed that is not the expected shape", () => {
    expect(() => parseEventResults({ ok: true, apiVersion: "2", channelId: null, results: [] }, ORIGIN)).toThrow();
    expect(() => parseEventResults({ ok: true, apiVersion: "1", channelId: "general", results: [] }, ORIGIN)).toThrow();
    expect(() => parseEventResults({ ok: true, apiVersion: "1", channelId: null }, ORIGIN)).toThrow();
  });

  it("sorts placements by place", () => {
    const feed = parseEventResults(wire({ ...item, placements: [...item.placements].reverse() }), ORIGIN);
    expect(feed.results[0]!.placements.map((row) => row.place)).toEqual([1, 2, 3]);
  });
});

describe("event results post (#135)", () => {
  it("writes medals, prizes and paid state, escaping names", () => {
    expect(placementLine(item.placements[0]!)).toBe("🥇 **First House** · 100,000 Solaris (paid) · A golden thumper");
    expect(placementLine(item.placements[1]!)).toBe("🥈 **Second\\_Sietch** · 50,000 Solaris (not paid yet)");
    expect(placementLine(item.placements[2]!)).toBe("🥉 **Third Crew** · A title");
    expect(placementLine({ place: 4, name: "Fourth", prizeSolaris: "0", prizeItems: "", paid: false })).toBe("4. **Fourth**");
  });

  it("adds totals, attendance, photos and the staff note without pings", () => {
    const text = resultsText(item);
    expect(text).toContain("## 🏆 Results: Base \\*Race\\*");
    expect(text).toContain("Prizes paid into player banks: 100,000 Solaris");
    expect(text).toContain("Attendance: 12 attended · 12 × 5,000 Solaris paid");
    expect(text).toContain("2 photos on the results page.");
    expect(text).toContain("Thanks @\u200beveryone for building.");
    expect(resultsText({ ...item, placements: [], prizesPaid: "0", attendance: null, photos: 0, note: "" }))
      .toBe("## 🏆 Results: Base \\*Race\\*\nNo placements were listed for this event.");
  });

  it("puts the post in the server's language with the phrase catalog", () => {
    const text = resultsText(item, (line) => translateText("de", line));
    expect(text).toContain("## 🏆 Ergebnisse: Base \\*Race\\*");
    expect(text).toContain("🥇 **First House** · 100,000 Solaris (ausgezahlt) · A golden thumper");
    expect(text).toContain("🥈 **Second\\_Sietch** · 50,000 Solaris (noch nicht ausgezahlt)");
    expect(text).toContain("Teilnahme: 12 anwesend · 12 × 5,000 Solaris ausgezahlt");
    expect(text).toContain("2 Fotos auf der Ergebnisseite.");
    expect(translateText("ja", "See the results")).toBe("結果を見る");
  });

  it("translates line by line but never the staff note", () => {
    const translate = vi.fn((text: string) => `[${text}]`);
    const text = resultsText(item, translate);
    expect(text.split("\n\n")[1]).toBe("Thanks @\u200beveryone for building.");
    expect(translate).not.toHaveBeenCalledWith(expect.stringContaining("Thanks"));
  });

  it("keeps the post under Discord's 2,000 characters, shortening rows before dropping places", () => {
    const row = (place: number, name = "N".repeat(80)) => ({ place, name, prizeSolaris: "1000000000000", prizeItems: "I".repeat(200), paid: false });
    const longest = resultsText({ ...item, note: "x".repeat(1_000), placements: Array.from({ length: 10 }, (_, index) => row(index + 1)) });
    expect(longest.length).toBeLessThanOrEqual(2_000);
    expect(longest).toContain(`${"x".repeat(599)}…`);
    expect(longest).not.toContain("x".repeat(600));
    expect(longest).toContain("🥉");
    expect(longest).toContain("10. **");
    const wordy = resultsText({ ...item, placements: Array.from({ length: 10 }, (_, index) => row(index + 1)) }, (text) => `${text} ${text}`);
    expect(wordy.length).toBeLessThanOrEqual(2_000);
    expect(wordy).toContain("🥉");
    expect(wordy).toMatch(/\d+ more places on the results page\./);
    const shortened = resultsText({ ...item, note: "", placements: Array.from({ length: 10 }, (_, index) => row(index + 1, "Name")) });
    expect(shortened.length).toBeLessThanOrEqual(2_000);
    expect(shortened).toContain("10. **Name**");
    expect(shortened).not.toContain("more place");
    expect(shortened).toContain(`${"I".repeat(59)}…`);
  });

  it("draws a described podium picture and a link button, replacing old attachments on edit", async () => {
    const image = await createPodiumImage(item);
    expect(image.name).toBe("event-results-podium.png");
    expect(image.description).toBe("Podium for Base *Race*: 1. First House, 2. Second_Sietch, 3. Third Crew");
    const message = await buildResultsMessage(item, "en");
    expect(message.attachments).toEqual([]);
    expect(message.allowedMentions).toEqual({ parse: [] });
    expect(JSON.stringify(message.components)).toContain(`"url":"${ORIGIN}/events/base-race/results"`);
    expect((await buildResultsMessage({ ...item, url: null }, "en")).components).toEqual([]);
  });

  it("draws a podium in another language and with empty places", async () => {
    const image = await createPodiumImage({ ...item, placements: [item.placements[0]!] }, "de");
    expect(image.description).toBe("Podium for Base *Race*: 1. First House");
  });

  it("reads the channel setting", () => {
    expect(loadResultsChannel({})).toEqual({ mode: "event-channel" });
    expect(loadResultsChannel({ EVENT_RESULTS_CHANNEL_ID: " OFF " })).toEqual({ mode: "off" });
    expect(loadResultsChannel({ EVENT_RESULTS_CHANNEL_ID: "123456789012345678" })).toEqual({ mode: "channel", channelId: "123456789012345678" });
    expect(() => loadResultsChannel({ EVENT_RESULTS_CHANNEL_ID: "results" })).toThrow();
  });

  it("changes the shown key when a prize becomes paid, not when only the link moves", () => {
    const paid = { ...item, placements: item.placements.map((row) => ({ ...row, paid: true })) };
    expect(shownKey(paid)).not.toBe(shownKey(item));
    expect(shownKey({ ...item, url: null })).toBe(shownKey(item));
  });
});

/** In-memory storage with the same claim rules as the PostgreSQL repository. */
function memoryStorage(): EventResultsStorage & { rows: Map<string, ResultsPost> } {
  const rows = new Map<string, ResultsPost>();
  return {
    rows,
    initialize: () => Promise.resolve(),
    find: (eventId) => Promise.resolve(rows.has(eventId) ? { ...rows.get(eventId)! } : null),
    claim: (post) => {
      if (rows.has(post.eventId)) return Promise.resolve(false);
      rows.set(post.eventId, { ...post, messageId: null });
      return Promise.resolve(true);
    },
    setMessage: (eventId, channelId, messageId) => {
      const row = rows.get(eventId);
      if (row) rows.set(eventId, { ...row, channelId, messageId });
      return Promise.resolve();
    },
    release: (eventId) => {
      if (rows.get(eventId)?.messageId === null) rows.delete(eventId);
      return Promise.resolve();
    },
    claimRevision: (eventId, from, to) => {
      const row = rows.get(eventId);
      if (!row || row.revision !== from || !row.messageId) return Promise.resolve(false);
      rows.set(eventId, { ...row, revision: to });
      return Promise.resolve(true);
    },
    releaseStale: () => Promise.resolve(),
    prune: () => Promise.resolve(),
  };
}

const log = () => ({ info: vi.fn(), warn: vi.fn() });

function service(feed: () => EventResultsFeed, overrides: Partial<EventResultsDeps> = {}, channelId: string | null = null) {
  const storage = memoryStorage();
  let next = 0;
  const deps: EventResultsDeps = {
    results: () => Promise.resolve(feed()),
    usable: () => Promise.resolve(true),
    post: vi.fn(() => Promise.resolve(`50000000000000000${next++}`)),
    edit: vi.fn(() => Promise.resolve()),
    language: () => "en",
    translate: (text) => text,
    ...overrides,
  };
  const logger = log();
  return { storage, deps, logger, results: new EventResultsService(channelId, storage, deps, logger) };
}

describe("EventResultsService (#135)", () => {
  it("posts each event once in the dashboard's event channel", async () => {
    const { results, deps, storage } = service(() => ({ channelId: CHANNEL, results: [item] }));
    expect(await results.tick()).toEqual(["base-race"]);
    expect(await results.tick()).toEqual([]);
    expect(deps.post).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.post).mock.calls[0]![0]).toBe(CHANNEL);
    expect(storage.rows.get("base-race")).toMatchObject({ channelId: CHANNEL, messageId: "500000000000000000", revision: shownKey(item) });
  });

  it("uses the configured channel over the dashboard's", async () => {
    const { results, deps } = service(() => ({ channelId: CHANNEL, results: [item] }), {}, "123456789012345678");
    await results.tick();
    expect(vi.mocked(deps.post).mock.calls[0]![0]).toBe("123456789012345678");
  });

  it("posts nothing and warns once without a usable channel", async () => {
    const none = service(() => ({ channelId: null, results: [item] }));
    await none.results.tick();
    await none.results.tick();
    expect(none.deps.post).not.toHaveBeenCalled();
    expect(none.logger.warn).toHaveBeenCalledTimes(1);
    const refused = service(() => ({ channelId: CHANNEL, results: [item] }), { usable: () => Promise.resolve(false) });
    await refused.results.tick();
    expect(refused.deps.post).not.toHaveBeenCalled();
  });

  it("edits the post once when the results change", async () => {
    let current = item;
    const { results, deps, storage } = service(() => ({ channelId: CHANNEL, results: [current] }));
    await results.tick();
    current = { ...item, placements: item.placements.map((row) => ({ ...row, paid: true })) };
    expect(await results.tick()).toEqual(["base-race"]);
    expect(await results.tick()).toEqual([]);
    expect(deps.edit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.edit).mock.calls[0]!.slice(0, 2)).toEqual([CHANNEL, "500000000000000000"]);
    expect(storage.rows.get("base-race")!.revision).toBe(shownKey(current));
  });

  it("gives the claim back when Discord refuses the first post", async () => {
    const post = vi.fn().mockRejectedValueOnce(new Error("Missing Access")).mockResolvedValue("500000000000000009");
    const { results, storage } = service(() => ({ channelId: CHANNEL, results: [item] }), { post });
    expect(await results.tick()).toEqual([]);
    expect(storage.rows.has("base-race")).toBe(false);
    expect(await results.tick()).toEqual(["base-race"]);
  });

  it("posts again when the old post was deleted, and retries other failed edits", async () => {
    let current = item;
    const edit = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("Server error"), { code: 0 }))
      .mockRejectedValueOnce(Object.assign(new Error("Unknown Message"), { code: 10008 }));
    const { results, deps, storage } = service(() => ({ channelId: CHANNEL, results: [current] }), { edit });
    await results.tick();
    current = { ...item, note: "Updated." };
    expect(await results.tick()).toEqual([]);
    expect(storage.rows.get("base-race")!.revision).toBe(shownKey(item));
    expect(await results.tick()).toEqual(["base-race"]);
    expect(deps.post).toHaveBeenCalledTimes(2);
    expect(storage.rows.get("base-race")).toMatchObject({ messageId: "500000000000000001", revision: shownKey(current) });
  });

  it("keeps going when the dashboard is unreachable", async () => {
    const { results, logger } = service(() => { throw new Error("down"); });
    expect(await results.tick()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("posts a backlog oldest first", async () => {
    const older = { ...item, eventId: "older", updatedAt: "2027-06-01T19:30:00.000Z" };
    const { results } = service(() => ({ channelId: CHANNEL, results: [item, older] }));
    expect(await results.tick()).toEqual(["older", "base-race"]);
  });
});
