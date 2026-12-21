import { describe, expect, it, vi } from "vitest";

import type { CheckInPost, EventCheckInStorage } from "../../../../src/infrastructure/database/events/EventCheckInRepository.js";
import { EventCheckInUnavailableError, parseEventCheckIn, parseOpenCheckIns, type EventCheckInResult, type OpenCheckIn } from "../../../../src/infrastructure/http/dashboard/DashboardEventsClient.js";
import { EventCheckInButton } from "../../../../src/interaction-handlers/community/events/event-check-in-button.js";
import { EventCheckInService, type EventCheckInDeps } from "../../../../src/modules/community/events/EventCheckInService.js";
import { buildCheckInMessage, checkInButtonId, formatCheckInReply, loadCheckInChannel, parseCheckInId } from "../../../../src/modules/community/events/eventCheckIn.js";
import { isKnownComponentInteraction } from "../../../../src/support/interactions/componentCustomIds.js";

const NOW = Date.parse("2027-04-10T18:05:00.000Z");
const event: OpenCheckIn = {
  id: "spice-race",
  title: "Spice *Race*",
  startsAt: "2027-04-10T18:00:00.000Z",
  closesAt: "2027-04-10T18:30:00.000Z",
  url: "https://dashboard.example.com/events#spice-race",
};
const result = (outcome: EventCheckInResult["outcome"], attendeeSolaris = "25000"): EventCheckInResult => ({
  outcome,
  event: { id: "spice-race", title: "Spice Race", opensAt: event.startsAt, closesAt: event.closesAt, attendeeSolaris },
});
const json = (value: unknown): string => JSON.stringify(value);

describe("event check-in post and replies (#105)", () => {
  it("routes its button and nothing else", () => {
    expect(checkInButtonId("spice-race")).toBe("event-checkin:spice-race");
    expect(parseCheckInId("event-checkin:spice-race")).toBe("spice-race");
    expect(parseCheckInId("event-checkin:Spice Race")).toBeNull();
    expect(parseCheckInId("event-rsvp:join:spice-race")).toBeNull();
    expect(isKnownComponentInteraction({ isButton: () => true, isAnySelectMenu: () => false, isModalSubmit: () => false, customId: "event-checkin:spice-race" } as never)).toBe(true);
  });

  it("posts an open button with the close time and the event page, and a disabled one when closed", () => {
    const open = json(buildCheckInMessage(event, true));
    expect(open).toContain("Check in: Spice \\\\*Race\\\\*");
    expect(open).toContain(`<t:${Math.floor(Date.parse(event.closesAt) / 1000)}:R>`);
    expect(open).toContain('"custom_id":"event-checkin:spice-race"');
    expect(open).toContain('"url":"https://dashboard.example.com/events#spice-race"');
    expect(open).toContain('"disabled":false');
    expect(buildCheckInMessage(event, true).allowedMentions).toEqual({ parse: [] });
    const closed = json(buildCheckInMessage({ ...event, url: null }, false));
    expect(closed).toContain("Check-in closed");
    expect(closed).toContain('"disabled":true');
    expect(closed).not.toContain('"url"');
  });

  it("answers every outcome, with the reward only when there is one", () => {
    expect(formatCheckInReply(result("checked-in"))).toBe("✅ You're checked in to **Spice Race**. The attendance reward (25,000 Solaris) is paid into your player bank when staff pay attendees.");
    expect(formatCheckInReply(result("checked-in", "0"))).toBe("✅ You're checked in to **Spice Race**.");
    expect(formatCheckInReply(result("already"))).toContain("already counted as present");
    expect(formatCheckInReply(result("not-signed-up"))).toContain("didn't sign up");
    expect(formatCheckInReply(result("full"))).toContain("is full");
    expect(formatCheckInReply(result("not-open"))).toContain(`<t:${Math.floor(Date.parse(event.startsAt) / 1000)}:R>`);
    expect(formatCheckInReply(result("closed"))).toContain("has ended");
  });

  it("reads the channel setting", () => {
    expect(loadCheckInChannel({})).toBeNull();
    expect(loadCheckInChannel({ EVENT_CHECK_IN_CHANNEL_ID: " off " })).toBeNull();
    expect(loadCheckInChannel({ EVENT_CHECK_IN_CHANNEL_ID: "123456789012345678" })).toBe("123456789012345678");
    expect(() => loadCheckInChannel({ EVENT_CHECK_IN_CHANNEL_ID: "#events" })).toThrow("EVENT_CHECK_IN_CHANNEL_ID");
  });

  it("drops list entries that do not parse and rejects bad answers", () => {
    const origin = "https://dashboard.example.com";
    const list = parseOpenCheckIns({ ok: true, apiVersion: "1", events: [
      event,
      { ...event, id: "Bad Id" },
      { ...event, id: "backwards", closesAt: event.startsAt },
      { ...event, id: "elsewhere", url: "https://evil.example/events" },
    ] }, origin);
    expect(list.map((entry) => [entry.id, entry.url])).toEqual([["spice-race", event.url], ["elsewhere", null]]);
    expect(() => parseOpenCheckIns({ ok: true, apiVersion: "2", events: [] }, origin)).toThrow();
    expect(() => parseEventCheckIn({ ok: true, apiVersion: "1", outcome: "teleported", event: result("checked-in").event })).toThrow();
    expect(() => parseEventCheckIn({ ok: true, apiVersion: "1", outcome: "checked-in", event: { ...result("checked-in").event, attendeeSolaris: "-5" } })).toThrow();
  });
});

function memoryStorage(): EventCheckInStorage & { rows: Map<string, CheckInPost & { closed: boolean }> } {
  const rows = new Map<string, CheckInPost & { closed: boolean }>();
  return {
    rows,
    initialize: () => Promise.resolve(),
    claim: (post) => {
      if (rows.has(post.eventId)) return Promise.resolve(false);
      rows.set(post.eventId, { ...post, messageId: null, closed: false });
      return Promise.resolve(true);
    },
    setMessage: (eventId, messageId) => { rows.get(eventId)!.messageId = messageId; return Promise.resolve(); },
    release: (eventId) => { if (rows.get(eventId)?.messageId === null) rows.delete(eventId); return Promise.resolve(); },
    claimEnded: (now) => {
      const ended = [...rows.values()].filter((row) => !row.closed && row.closesAt <= now);
      for (const row of ended) row.closed = true;
      return Promise.resolve(ended.map((row) => ({ eventId: row.eventId, channelId: row.channelId, messageId: row.messageId, title: row.title, closesAt: row.closesAt })));
    },
    prune: () => Promise.resolve(),
  };
}

function setup(overrides: Partial<EventCheckInDeps> = {}) {
  let now = NOW;
  const storage = memoryStorage();
  const deps: EventCheckInDeps = {
    open: vi.fn<EventCheckInDeps["open"]>(() => Promise.resolve([event])),
    usable: vi.fn<EventCheckInDeps["usable"]>(() => Promise.resolve(true)),
    post: vi.fn<EventCheckInDeps["post"]>(() => Promise.resolve("900000000000000001")),
    edit: vi.fn<EventCheckInDeps["edit"]>(() => Promise.resolve()),
    translate: (text) => text,
    ...overrides,
  };
  const log = { info: vi.fn(), warn: vi.fn() };
  const service = new EventCheckInService("123456789012345678", storage, deps, log, () => now);
  return { service, storage, deps, log, setNow: (value: number) => { now = value; } };
}

describe("event check-in service (#105)", () => {
  it("posts each open event once and closes it when its 30 minutes end", async () => {
    const { service, storage, deps, setNow } = setup();
    expect(await service.tick()).toEqual(["spice-race"]);
    expect(await service.tick()).toEqual([]);
    expect(deps.post).toHaveBeenCalledTimes(1);
    expect(storage.rows.get("spice-race")?.messageId).toBe("900000000000000001");
    setNow(Date.parse(event.closesAt));
    vi.mocked(deps.open).mockResolvedValue([]);
    await service.tick();
    expect(deps.edit).toHaveBeenCalledWith("123456789012345678", "900000000000000001", expect.objectContaining({ content: expect.stringContaining("Check-in closed") }));
    await service.tick();
    expect(deps.edit).toHaveBeenCalledTimes(1);
  });

  it("gives the claim back when Discord refuses the post, and tries again", async () => {
    const post = vi.fn<EventCheckInDeps["post"]>().mockRejectedValueOnce(new Error("Missing Access")).mockResolvedValue("900000000000000002");
    const { service, storage, log } = setup({ post });
    expect(await service.tick()).toEqual([]);
    expect(storage.rows.has("spice-race")).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Unable to post check-in"), expect.any(Error));
    expect(await service.tick()).toEqual(["spice-race"]);
  });

  it("skips events that ended, an unusable channel and a dashboard error without throwing", async () => {
    const ended = setup({ open: () => Promise.resolve([{ ...event, closesAt: "2027-04-10T18:04:00.000Z" }]) });
    expect(await ended.service.tick()).toEqual([]);
    const blocked = setup({ usable: () => Promise.resolve(false) });
    expect(await blocked.service.tick()).toEqual([]);
    await blocked.service.tick();
    expect(blocked.log.warn).toHaveBeenCalledTimes(1);
    expect(blocked.deps.post).not.toHaveBeenCalled();
    const down = setup({ open: () => Promise.reject(new Error("503")) });
    expect(await down.service.tick()).toEqual([]);
    expect(down.log.warn).toHaveBeenCalledWith(expect.stringContaining("Unable to read open event check-ins"), expect.any(Error));
  });
});

describe("Check in button (#105)", () => {
  function press(options: { guildId?: string | null; checkIn?: () => Promise<EventCheckInResult>; customId?: string } = {}) {
    const reply = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());
    const editReply = vi.fn<(payload: unknown) => Promise<void>>(() => Promise.resolve());
    const checkIn = vi.fn(options.checkIn ?? (() => Promise.resolve(result("checked-in"))));
    const interaction = {
      customId: options.customId ?? "event-checkin:spice-race",
      guildId: options.guildId === undefined ? "111111111111111111" : options.guildId,
      user: { id: "222222222222222222" },
      client: { dashboardEvents: { checkIn }, allowedGuildIds: ["111111111111111111"] },
      reply,
      editReply,
      deferReply: vi.fn(() => Promise.resolve()),
    };
    const handler = { container: { logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } } };
    const run = () => (EventCheckInButton.prototype as unknown as { handle(this: unknown, interaction: unknown): Promise<void> }).handle.call(handler, interaction);
    return { run, reply, editReply, checkIn };
  }

  it("checks in the presser and answers privately", async () => {
    const { run, editReply, checkIn } = press();
    await run();
    expect(checkIn).toHaveBeenCalledWith("spice-race", "222222222222222222");
    expect(json(editReply.mock.calls[0]?.[0])).toContain("You're checked in to **Spice Race**.");
  });

  it("refuses presses outside the served server and explains dashboard trouble", async () => {
    const outside = press({ guildId: "999999999999999999" });
    await outside.run();
    expect(outside.checkIn).not.toHaveBeenCalled();
    expect(json(outside.reply.mock.calls[0]?.[0])).toContain("Check-in isn't available right now.");
    const gone = press({ checkIn: () => Promise.reject(new EventCheckInUnavailableError("missing")) });
    await gone.run();
    expect(json(gone.editReply.mock.calls[0]?.[0])).toContain("This event is no longer published.");
    const busy = press({ checkIn: () => Promise.reject(new EventCheckInUnavailableError("busy")) });
    await busy.run();
    expect(json(busy.editReply.mock.calls[0]?.[0])).toContain("Lots of check-ins right now.");
  });
});
