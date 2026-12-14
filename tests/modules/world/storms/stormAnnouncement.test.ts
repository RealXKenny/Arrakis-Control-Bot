import { createPanelStorage } from "../../../helpers/panelStorage.js";
import { Collection, type Client, type MessageCreateOptions } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildStormPanel, createStormAnnouncer, loadStormTimeline, parseCoriolisEnd, readStormChannelId, stormWindowFromEnd } from "../../../../src/modules/world/storms/stormAnnouncement.js";
import { timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline.js";

const channelId = "123456789012345678";
const end = Date.parse("2026-09-15T11:00:00Z");
// The storm builds up 9 hours and peaks about an hour before the wipe at the cycle boundary.
const start = end - (9 * 60 + 61) * 60 * 1000;
const timeline = timelineFromWipe(end, "console", start - 1);
afterEach(() => vi.unstubAllEnvs());

function setup(apiEnd = end) {
  vi.stubEnv("DISCORD_SHARD_ID", "0");
  const history = new Collection<string, { id: string; createdTimestamp: number; author: { id: string }; components: MessageCreateOptions["components"]; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }>();
  const edit = vi.fn().mockResolvedValue(undefined);
  const fetchHistory = vi.fn().mockImplementation((options: unknown) => typeof options === "object" && options !== null && "message" in options ?
    history.has(String(options.message)) ? Promise.resolve(history.get(String(options.message))) : Promise.reject({ code: 10008 }) : Promise.resolve(history));
  const send = vi.fn().mockImplementation((payload: MessageCreateOptions) => {
    const id = String(history.size + 1);
    history.set(id, { id, createdTimestamp: Date.now(), author: { id: "bot" }, components: payload.components, edit, delete: vi.fn() });
    return Promise.resolve(history.get(id));
  });
  const call = vi.fn().mockResolvedValue({ coriolisNextCycleAt: new Date(apiEnd).toISOString() });
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, duneApi: { call }, channels: { fetch: vi.fn().mockResolvedValue({ id: channelId, isSendable: () => true, messages: { fetch: fetchHistory }, send }) } } as unknown as Client;
  return { client, call, fetchHistory, history, send, edit };
}

describe("API-backed Coriolis storm announcements", () => {
  it("starts the storm window at the build-up, 10 hours 1 minute before the API cycle boundary", () => {
    expect(stormWindowFromEnd(end)).toEqual({ start, end });
    expect(parseCoriolisEnd({ coriolisNextCycleAt: new Date(end).toISOString() })).toBe(end);
    expect(parseCoriolisEnd({ coriolisNextCycleAt: end / 1000 })).toBe(end);
    expect(parseCoriolisEnd({ coriolisNextCycleAt: end })).toBe(end);
  });

  it("validates the dedicated channel and API value", () => {
    expect(readStormChannelId({})).toBeNull();
    expect(readStormChannelId({ STORM_CHANNEL_ID: channelId })).toBe(channelId);
    expect(() => parseCoriolisEnd({})).toThrow("did not return");
    expect(() => parseCoriolisEnd({ coriolisNextCycleAt: "bad" })).toThrow("invalid");
  });

  it("includes the live API window, banner, and countdowns", () => {
    const panel = buildStormPanel(timeline, start - 1);
    const json = JSON.stringify(panel.components);
    expect(json).toContain("attachment://coriolis-storm.png");
    expect(json).toContain(`<t:${start / 1000}:f>`);
    expect(json).toContain(`<t:${end / 1000}:F>`);
    expect(json).toContain("Storm stages");
    expect(json).toContain("What stays safe");
    expect(json).toContain("Times from this server's Console.");
    expect(json).not.toContain("API cycle end");
    expect(json).not.toContain("Live Console schedule");
    expect(json).not.toContain("Coriolis end");
    expect(panel.files).toHaveLength(1);
  });

  it("reads lightweight map markers and sends each API cycle once", async () => {
    const { client, call, send } = setup();
    const announce = createStormAnnouncer(client, channelId);
    await announce(start - 60_000);
    await announce(start - 30_000);
    expect(call).toHaveBeenCalledWith("GET", "/api/map/markers", { query: { static: 0 }, cacheTtlMs: 15_000 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("restores a missing panel during the cycle", async () => {
    const { client, history, send } = setup();
    const announce = createStormAnnouncer(client, channelId);
    await announce(start);
    expect(send).toHaveBeenCalledTimes(1);
    history.clear();
    await announce(start + 60_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("falls back to the weekly schedule when the Console has no cycle or can't be reached", async () => {
    const now = Date.parse("2026-12-08T08:00:00Z");
    const offline = { duneApi: { call: vi.fn().mockRejectedValue(new Error("offline")) } } as unknown as Client;
    const fallback = await loadStormTimeline(offline, now);
    expect(fallback.source).toBe("schedule");
    expect(new Date(fallback.wipeAt).toISOString()).toBe("2026-12-08T10:00:00.000Z");
    const stale = { duneApi: { call: vi.fn().mockResolvedValue({ coriolisNextCycleAt: new Date(now - 60_000).toISOString() }) } } as unknown as Client;
    expect((await loadStormTimeline(stale, now)).source).toBe("schedule");
    vi.stubEnv("STORM_FALLBACK_SCHEDULE", "off");
    await expect(loadStormTimeline(offline, now)).rejects.toThrow("offline");
    const live = { duneApi: { call: vi.fn().mockResolvedValue({ coriolisNextCycleAt: new Date(end).toISOString() }) } } as unknown as Client;
    expect(await loadStormTimeline(live, start)).toMatchObject({ source: "console", wipeAt: end, buildUpAt: start });
  });

  it("recognizes its own prior panel after restart", async () => {
    const { client, fetchHistory, send, edit } = setup();
    fetchHistory.mockResolvedValue(new Collection([["1", { id: "1", createdTimestamp: start - 1000, author: { id: "bot" }, edit, components: [{ content: `Coriolis end ${end / 1000}` }] }]]));
    await createStormAnnouncer(client, channelId)(start - 60_000);
    expect(send).not.toHaveBeenCalled();
    expect(edit).toHaveBeenCalledOnce();
  });

  it("retries history and send failures", async () => {
    const { client, fetchHistory, send } = setup();
    const announce = createStormAnnouncer(client, channelId);
    fetchHistory.mockRejectedValueOnce(new Error("history unavailable"));
    await expect(announce(start - 60_000)).rejects.toThrow("history unavailable");
    send.mockRejectedValueOnce(new Error("send unavailable"));
    await expect(announce(start - 60_000)).rejects.toThrow("send unavailable");
    await announce(start - 60_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("updates the same panel across storm phases and subsequent cycles", async () => {
    const { client, call, send, edit } = setup();
    const announce = createStormAnnouncer(client, channelId);
    await announce(start - 1);
    expect(JSON.stringify(send.mock.lastCall)).toContain("Storm warning: leave the Deep Desert");
    await announce(start);
    expect(JSON.stringify(edit.mock.lastCall)).toContain("Storm building up");
    await announce(end - 30 * 60_000);
    expect(JSON.stringify(edit.mock.lastCall)).toContain("Storm peak");
    call.mockResolvedValue({ coriolisNextCycleAt: end + 7 * 86400000 });
    await announce(end + 1);
    expect(JSON.stringify(edit.mock.lastCall)).toContain("Deep Desert reset: new layout");
    await announce(end + 7 * 3_600_000);
    expect(JSON.stringify(edit.mock.lastCall)).toContain("Next storm approaching");
    expect(send).toHaveBeenCalledOnce();
  });

  it("removes duplicate bot storm panels without deleting other messages", async () => {
    const { client, history, send, edit } = setup();
    const remove = vi.fn();
    const unrelated = vi.fn();
    const old = { id: "old", createdTimestamp: start, author: { id: "bot" }, components: buildStormPanel(timeline).components, edit, delete: vi.fn() };
    history.set("new", { ...old, id: "new", delete: remove });
    history.set("human", { ...old, id: "human", author: { id: "human" }, delete: unrelated });
    history.set("old", old);
    await createStormAnnouncer(client, channelId)(start - 1);
    expect(remove).toHaveBeenCalledOnce();
    expect(unrelated).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
