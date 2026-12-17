import { describe, expect, it, vi } from "vitest";

import type { EventVoiceChannel, EventVoiceChannelStorage } from "../../../../src/infrastructure/database/events/EventVoiceChannelRepository.js";
import { EMPTY_FOR_MS, EventVoiceChannelService, OPEN_BEFORE_MS, channelName, eventPhase, type EventInfo, type EventVoiceDeps } from "../../../../src/modules/community/events/EventVoiceChannelService.js";

const MINUTE = 60_000;
const START = Date.parse("2027-01-10T18:00:00Z");

function memoryStorage() {
  const rows = new Map<string, EventVoiceChannel>();
  const key = (guildId: string, eventId: string) => `${guildId}:${eventId}`;
  const update = (guildId: string, eventId: string, change: Partial<EventVoiceChannel>) => {
    const row = rows.get(key(guildId, eventId));
    if (row) Object.assign(row, change);
    return Promise.resolve();
  };
  const storage: EventVoiceChannelStorage = {
    initialize: () => Promise.resolve(),
    list: (guildIds) => Promise.resolve([...rows.values()].filter((row) => guildIds.includes(row.guildId)).map((row) => ({ ...row }))),
    claim: (guildId, eventId) => {
      if (rows.has(key(guildId, eventId))) return Promise.resolve(false);
      rows.set(key(guildId, eventId), { guildId, eventId, channelId: null, emptySince: null, closed: false, createdAt: new Date() });
      return Promise.resolve(true);
    },
    setChannel: (guildId, eventId, channelId) => update(guildId, eventId, { channelId }),
    setEmptySince: (guildId, eventId, emptySince) => update(guildId, eventId, { emptySince }),
    close: (guildId, eventId) => update(guildId, eventId, { closed: true, emptySince: null }),
    remove: (guildId, eventId) => { rows.delete(key(guildId, eventId)); return Promise.resolve(); },
  };
  return { storage, rows };
}

interface FakeChannel { name: string; people: number }

function setup(events: EventInfo[]) {
  const { storage, rows } = memoryStorage();
  const channels = new Map<string, FakeChannel>();
  let nextId = 1;
  let clock = START - OPEN_BEFORE_MS - MINUTE;
  const deps = {
    guildIds: () => ["g"],
    events: vi.fn<(guildId: string) => Promise<EventInfo[]>>(() => Promise.resolve(events.map((event) => ({ ...event })))),
    createChannel: vi.fn<(guildId: string, name: string, categoryId: string | undefined) => Promise<string>>((_guildId, name) => {
      const id = `c${nextId++}`;
      channels.set(id, { name, people: 0 });
      return Promise.resolve(id);
    }),
    channel: vi.fn<EventVoiceDeps["channel"]>((_guildId, channelId) => {
      const channel = channels.get(channelId);
      if (!channel) return Promise.resolve(null);
      return Promise.resolve({
        name: channel.name,
        occupied: channel.people > 0,
        rename: (name: string) => { channel.name = name; return Promise.resolve(); },
        delete: () => { channels.delete(channelId); return Promise.resolve(); },
      });
    }),
    isReady: () => true,
  } satisfies EventVoiceDeps;
  const log = { info: vi.fn(), warn: vi.fn() };
  const service = new EventVoiceChannelService({ categoryId: "800000000000000008" }, storage, deps, log, () => clock);
  return { service, deps, channels, rows, log, events, at: (time: number) => { clock = time; } };
}

const event = (change: Partial<EventInfo> = {}): EventInfo => ({ id: "e1", name: "Spice Run", status: "scheduled", startsAt: START, endsAt: START + 60 * MINUTE, external: true, ...change });

describe("event phases and names (#52)", () => {
  it("opens 10 minutes before the start and is over at the end, when cancelled or gone", () => {
    expect(eventPhase(event(), START - OPEN_BEFORE_MS - 1)).toBe("early");
    expect(eventPhase(event(), START - OPEN_BEFORE_MS)).toBe("open");
    expect(eventPhase(event({ status: "active" }), START + 30 * MINUTE)).toBe("open");
    expect(eventPhase(event(), START + 60 * MINUTE)).toBe("over");
    expect(eventPhase(event({ status: "canceled" }), START)).toBe("over");
    expect(eventPhase(event({ status: "completed" }), START)).toBe("over");
    expect(eventPhase(null, START)).toBe("over");
    expect(eventPhase(event({ endsAt: null }), START + 600 * MINUTE)).toBe("open");
  });

  it("names the channel after the event within Discord's limit", () => {
    expect(channelName("  Spice   Run  ")).toBe("Spice Run");
    expect(channelName("x".repeat(150))).toHaveLength(100);
    expect(channelName("   ")).toBe("Community event");
  });
});

describe("event voice channels (#52)", () => {
  it("opens one channel named after the event 10 minutes before it starts, in the category", async () => {
    const { service, deps, at } = setup([event()]);
    await service.tick();
    expect(deps.createChannel).not.toHaveBeenCalled();
    at(START - OPEN_BEFORE_MS);
    await service.tick();
    await service.tick();
    expect(deps.createChannel).toHaveBeenCalledTimes(1);
    expect(deps.createChannel).toHaveBeenCalledWith("g", "Spice Run", "800000000000000008");
  });

  it("skips voice and stage events, which already have a channel", async () => {
    const { service, deps, at } = setup([event({ external: false })]);
    at(START);
    await service.tick();
    expect(deps.createChannel).not.toHaveBeenCalled();
  });

  it("removes the channel 15 minutes after the last person leaves once the event is over", async () => {
    const { service, channels, rows, events, at } = setup([event()]);
    at(START);
    await service.tick();
    channels.get("c1")!.people = 3;
    events[0]!.status = "completed";
    at(START + 61 * MINUTE);
    await service.tick();
    expect(channels.has("c1")).toBe(true);
    channels.get("c1")!.people = 0;
    at(START + 70 * MINUTE);
    await service.tick();
    at(START + 70 * MINUTE + EMPTY_FOR_MS - 1);
    await service.tick();
    expect(channels.has("c1")).toBe(true);
    at(START + 70 * MINUTE + EMPTY_FOR_MS);
    await service.tick();
    expect(channels.has("c1")).toBe(false);
    expect(rows.size).toBe(0);
  });

  it("restarts the count when someone joins again", async () => {
    const { service, channels, events, at } = setup([event()]);
    at(START);
    await service.tick();
    events[0]!.status = "completed";
    at(START + 61 * MINUTE);
    await service.tick();
    channels.get("c1")!.people = 1;
    at(START + 70 * MINUTE);
    await service.tick();
    channels.get("c1")!.people = 0;
    at(START + 71 * MINUTE);
    await service.tick();
    at(START + 61 * MINUTE + EMPTY_FOR_MS + MINUTE);
    await service.tick();
    expect(channels.has("c1")).toBe(true);
    at(START + 71 * MINUTE + EMPTY_FOR_MS);
    await service.tick();
    expect(channels.has("c1")).toBe(false);
  });

  it("keeps the channel while the event runs, even when empty, and follows a rename", async () => {
    const { service, channels, events, at } = setup([event()]);
    at(START);
    await service.tick();
    events[0]!.name = "Spice Run: Hagga Basin";
    at(START + 50 * MINUTE);
    await service.tick();
    expect(channels.get("c1")).toEqual({ name: "Spice Run: Hagga Basin", people: 0 });
  });

  it("counts a deleted event as over", async () => {
    const { service, channels, events, at } = setup([event()]);
    at(START);
    await service.tick();
    events.length = 0;
    await service.tick();
    at(START + EMPTY_FOR_MS);
    await service.tick();
    expect(channels.size).toBe(0);
  });

  it("doesn't reopen a channel staff deleted while the event runs, and forgets the event afterwards", async () => {
    const { service, deps, channels, rows, events, at } = setup([event()]);
    at(START);
    await service.tick();
    channels.delete("c1");
    await service.tick();
    await service.tick();
    expect(deps.createChannel).toHaveBeenCalledTimes(1);
    expect(rows.get("g:e1")?.closed).toBe(true);
    events[0]!.status = "completed";
    await service.tick();
    expect(rows.size).toBe(0);
  });

  it("never treats a failed event read as every event being over", async () => {
    const { service, deps, channels, log, at } = setup([event()]);
    at(START);
    await service.tick();
    deps.events.mockRejectedValue(new Error("Discord is down"));
    at(START + 120 * MINUTE);
    await service.tick();
    at(START + 240 * MINUTE);
    await service.tick();
    expect(channels.has("c1")).toBe(true);
    expect(log.warn).toHaveBeenCalled();
  });

  it("gives the claim back and waits 10 minutes when Discord refuses to create the channel", async () => {
    const { service, deps, rows, log, at } = setup([event()]);
    deps.createChannel.mockRejectedValueOnce(new Error("Missing Permissions"));
    at(START - OPEN_BEFORE_MS);
    await service.tick();
    expect(rows.size).toBe(0);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Manage Channels"), expect.any(Error));
    at(START - OPEN_BEFORE_MS + 5 * MINUTE);
    await service.tick();
    expect(deps.createChannel).toHaveBeenCalledTimes(1);
    at(START);
    await service.tick();
    expect(deps.createChannel).toHaveBeenCalledTimes(2);
    expect(rows.get("g:e1")?.channelId).toBe("c1");
  });

  it("gives back a claim left by a run that stopped mid-create, then opens the channel", async () => {
    const { service, deps, rows, at } = setup([event()]);
    rows.set("g:e1", { guildId: "g", eventId: "e1", channelId: null, emptySince: null, closed: false, createdAt: new Date() });
    at(START);
    await service.tick();
    await service.tick();
    expect(deps.createChannel).toHaveBeenCalledTimes(1);
    expect(rows.get("g:e1")?.channelId).toBe("c1");
  });

  it("closes a channel whose event moved to a later start, then reopens it in time", async () => {
    const { service, deps, channels, events, at } = setup([event()]);
    at(START);
    await service.tick();
    events[0]!.startsAt = START + 24 * 60 * MINUTE;
    events[0]!.endsAt = START + 25 * 60 * MINUTE;
    await service.tick();
    at(START + EMPTY_FOR_MS);
    await service.tick();
    expect(channels.size).toBe(0);
    at(START + 24 * 60 * MINUTE - OPEN_BEFORE_MS);
    await service.tick();
    expect(deps.createChannel).toHaveBeenCalledTimes(2);
  });
});
