import { Collection, type Client } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildStormAlertContent, buildStormPanel, createStormAnnouncer, readStormAlertConfig, safeStormAlertConfig, sendStormAlertIfDue, STORM_ALERT_TOGGLE_ID } from "../../../../src/modules/world/storms/stormAnnouncement";
import { toggleStormAlertRole } from "../../../../src/modules/world/storms/stormAlertToggle";
import { createPanelStorage } from "../../../helpers/panelStorage";
import { timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline";

const roleId = "223456789012345678";
const channelId = "123456789012345678";
const end = Date.parse("2026-09-15T11:00:00Z");
const start = end - (9 * 60 + 61) * 60 * 1000;
const config = { roleId, minutes: 60, leads: [60] };
afterEach(() => vi.unstubAllEnvs());

type FakeMessage = { id: string; createdTimestamp: number; author: { id: string }; content: string; components: unknown[]; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };

function fakeChannel() {
  const history = new Collection<string, FakeMessage>();
  const send = vi.fn().mockImplementation((payload: { content?: string; components?: unknown[] }) => {
    const id = String(history.size + 1);
    const message: FakeMessage = { id, createdTimestamp: Date.now(), author: { id: "bot" }, content: payload.content ?? "", components: payload.components ?? [], edit: vi.fn().mockResolvedValue(undefined), delete: vi.fn().mockImplementation(() => { history.delete(id); return Promise.resolve(); }) };
    history.set(id, message);
    return Promise.resolve(message);
  });
  const fetch = vi.fn().mockImplementation((options: unknown) => typeof options === "object" && options !== null && "message" in options
    ? history.has(String(options.message)) ? Promise.resolve(history.get(String(options.message))) : Promise.reject({ code: 10008 })
    : Promise.resolve(history));
  const channel = { id: channelId, isSendable: () => true, messages: { fetch }, send };
  return { channel, history, send };
}

describe("storm alert settings", () => {
  it("is off without a role and validates the role and lead time", () => {
    expect(readStormAlertConfig({})).toBeNull();
    expect(readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId })).toEqual({ roleId, minutes: 60, leads: [60] });
    expect(readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId, STORM_ALERT_MINUTES: "15" })).toEqual({ roleId, minutes: 15, leads: [15] });
    expect(() => readStormAlertConfig({ STORM_ALERT_ROLE_ID: "storm" })).toThrow("STORM_ALERT_ROLE_ID");
    expect(() => readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId, STORM_ALERT_MINUTES: "2" })).toThrow("STORM_ALERT_MINUTES");
    expect(() => readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId, STORM_ALERT_MINUTES: "1.5" })).toThrow("STORM_ALERT_MINUTES");
  });

  it("accepts up to three warning times, largest first", () => {
    expect(readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId, STORM_ALERT_MINUTES: "10, 60" })).toEqual({ roleId, minutes: 60, leads: [60, 10] });
    expect(() => readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId, STORM_ALERT_MINUTES: "60,30,15,5" })).toThrow("up to 3");
    expect(() => readStormAlertConfig({ STORM_ALERT_ROLE_ID: roleId, STORM_ALERT_MINUTES: "60,soon" })).toThrow("STORM_ALERT_MINUTES");
  });

  it("turns only the alerts off when a setting is wrong", () => {
    expect(safeStormAlertConfig({ STORM_ALERT_ROLE_ID: "nope" })).toBeNull();
  });
});

describe("storm alert pings", () => {
  const client = { user: { id: "bot" } } as unknown as Client;

  it("pings the role once inside the lead time and never outside it", async () => {
    const { channel, send } = fakeChannel();
    expect(await sendStormAlertIfDue(client, channel as never, config, { start, end }, start - 61 * 60_000)).toBe(false);
    expect(await sendStormAlertIfDue(client, channel as never, config, { start, end }, start - 30 * 60_000)).toBe(true);
    expect(await sendStormAlertIfDue(client, channel as never, config, { start, end }, start - 29 * 60_000)).toBe(false);
    expect(await sendStormAlertIfDue(client, channel as never, config, { start, end }, start)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ content: buildStormAlertContent(roleId, start, 60, end), allowedMentions: { parse: [], roles: [roleId] } }));
    expect(JSON.stringify(send.mock.calls[0]![0].components)).toContain("translate-post");
  });

  it("sends a first and a last warning once each, and only the latest one when the bot starts late", async () => {
    const twoStage = { roleId, minutes: 60, leads: [60, 10] };
    const { channel, history, send } = fakeChannel();
    await sendStormAlertIfDue(client, channel as never, twoStage, { start, end }, start - 50 * 60_000);
    await sendStormAlertIfDue(client, channel as never, twoStage, { start, end }, start - 40 * 60_000);
    await sendStormAlertIfDue(client, channel as never, twoStage, { start, end }, start - 9 * 60_000);
    await sendStormAlertIfDue(client, channel as never, twoStage, { start, end }, start - 5 * 60_000);
    expect(send.mock.calls.map(([payload]) => (payload as { content: string }).content)).toEqual([buildStormAlertContent(roleId, start, 60, end), buildStormAlertContent(roleId, start, 10, end)]);
    expect([...history.values()].map((message) => message.content)).toEqual([buildStormAlertContent(roleId, start, 10, end)]);
    const late = fakeChannel();
    await sendStormAlertIfDue(client, late.channel as never, twoStage, { start, end }, start - 5 * 60_000);
    expect(late.send).toHaveBeenCalledOnce();
    expect(late.send.mock.calls[0][0]).toMatchObject({ content: buildStormAlertContent(roleId, start, 10, end) });
  });

  it("removes its previous alert when the next storm is pinged, and leaves other messages alone", async () => {
    const { channel, history } = fakeChannel();
    await sendStormAlertIfDue(client, channel as never, config, { start, end }, start - 10 * 60_000);
    const human = { id: "human", createdTimestamp: 0, author: { id: "member" }, content: buildStormAlertContent(roleId, start, 60), components: [], edit: vi.fn(), delete: vi.fn() };
    history.set("human", human);
    const week = 7 * 86_400_000;
    await sendStormAlertIfDue(client, channel as never, config, { start: start + week, end: end + week }, start + week - 10 * 60_000);
    expect([...history.values()].filter((message) => message.author.id === "bot").map((message) => message.content)).toEqual([buildStormAlertContent(roleId, start + week, 60, end + week)]);
    expect(human.delete).not.toHaveBeenCalled();
  });

  it("adds the alert button to the panel only when alerts are on", () => {
    expect(JSON.stringify(buildStormPanel(timelineFromWipe(end, "console", start), start - 1).components)).not.toContain(STORM_ALERT_TOGGLE_ID);
    expect(JSON.stringify(buildStormPanel(timelineFromWipe(end, "console", start), start - 1, roleId).components)).toContain(STORM_ALERT_TOGGLE_ID);
  });

  it("posts the panel and the alert from the announcer", async () => {
    vi.stubEnv("DISCORD_SHARD_ID", "0");
    const { channel, send } = fakeChannel();
    const announcerClient = { panelStorage: createPanelStorage(), user: { id: "bot" }, duneApi: { call: vi.fn().mockResolvedValue({ coriolisNextCycleAt: new Date(end).toISOString() }) }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
    await createStormAnnouncer(announcerClient, channelId, false, config)(start - 5 * 60_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(send.mock.calls[0])).toContain(STORM_ALERT_TOGGLE_ID);
    expect(send.mock.calls[1][0]).toMatchObject({ content: buildStormAlertContent(roleId, start, 60, end) });
  });
});

describe("storm alert button", () => {
  it("adds the role to a member without it and removes it from a member with it", async () => {
    const roles = new Set<string>();
    const member = { roles: { cache: { has: (id: string) => roles.has(id) }, add: vi.fn((id: string) => { roles.add(id); return Promise.resolve(); }), remove: vi.fn((id: string) => { roles.delete(id); return Promise.resolve(); }) } };
    await expect(toggleStormAlertRole(member, roleId)).resolves.toBe("added");
    await expect(toggleStormAlertRole(member, roleId)).resolves.toBe("removed");
    expect(member.roles.add).toHaveBeenCalledOnce();
    expect(member.roles.remove).toHaveBeenCalledOnce();
  });
});
