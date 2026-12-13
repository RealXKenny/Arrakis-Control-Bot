import { Collection, type Client } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRebootAlertContent, readRebootAlertConfig, REBOOT_ALERT_TOGGLE_ID, safeRebootAlertConfig, sendRebootAlertIfDue } from "../../../../src/modules/world/reboots/rebootAlerts";
import { DEFAULT_REBOOT_SCHEDULE, isWipeReboot, nextReboot, readRebootSchedule } from "../../../../src/modules/world/reboots/rebootSchedule";

const roleId = "223456789012345678";
const channelId = "123456789012345678";
afterEach(() => vi.unstubAllEnvs());

const iso = (ms: number): string => new Date(ms).toISOString();

describe("reboot schedule", () => {
  it("lands on the next 4:00 AM Eastern every day, daylight saving included", () => {
    expect(iso(nextReboot(Date.parse("2026-12-12T18:49:00Z")))).toBe("2026-12-13T09:00:00.000Z");
    // 11 PM Eastern is already the next UTC day; still the coming morning.
    expect(iso(nextReboot(Date.parse("2026-12-13T04:00:00Z")))).toBe("2026-12-13T09:00:00.000Z");
    expect(iso(nextReboot(Date.parse("2026-12-13T09:00:00Z")))).toBe("2026-12-14T09:00:00.000Z");
    expect(iso(nextReboot(Date.parse("2026-07-01T12:00:00Z")))).toBe("2026-07-02T08:00:00.000Z");
    expect(iso(nextReboot(Date.parse("2026-03-07T12:00:00Z")))).toBe("2026-03-08T08:00:00.000Z");
    expect(iso(nextReboot(Date.parse("2026-10-31T12:00:00Z")))).toBe("2026-11-01T09:00:00.000Z");
  });

  it("marks only the Tuesday reboot as the Deep Desert wipe", () => {
    expect(isWipeReboot(Date.parse("2026-12-15T09:00:00Z"))).toBe(true);
    expect(isWipeReboot(Date.parse("2026-12-14T09:00:00Z"))).toBe(false);
    expect(isWipeReboot(Date.parse("2026-12-15T09:00:00Z"), { ...DEFAULT_REBOOT_SCHEDULE, wipeDay: null })).toBe(false);
  });

  it("reads a custom time, zone and wipe day", () => {
    expect(readRebootSchedule({})).toEqual(DEFAULT_REBOOT_SCHEDULE);
    const schedule = readRebootSchedule({ REBOOT_SCHEDULE: "06:30 Europe/Berlin", REBOOT_WIPE_DAY: "Wednesday" });
    expect(schedule).toEqual({ hour: 6, minute: 30, timeZone: "Europe/Berlin", wipeDay: 3 });
    expect(iso(nextReboot(Date.parse("2026-12-12T12:00:00Z"), schedule))).toBe("2026-12-13T05:30:00.000Z");
    expect(readRebootSchedule({ REBOOT_SCHEDULE: "05:00" }).timeZone).toBe("America/New_York");
    expect(readRebootSchedule({ REBOOT_WIPE_DAY: "off" }).wipeDay).toBeNull();
    expect(() => readRebootSchedule({ REBOOT_SCHEDULE: "25:00 UTC" })).toThrow("REBOOT_SCHEDULE");
    expect(() => readRebootSchedule({ REBOOT_SCHEDULE: "04:00 Mars/Olympus" })).toThrow("unknown time zone");
    expect(() => readRebootSchedule({ REBOOT_WIPE_DAY: "someday" })).toThrow("REBOOT_WIPE_DAY");
  });
});

describe("reboot alert settings", () => {
  it("is off without a role and validates every setting", () => {
    expect(readRebootAlertConfig({})).toBeNull();
    expect(readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId })).toEqual({ roleId, channelId, leads: [30, 5], schedule: DEFAULT_REBOOT_SCHEDULE });
    expect(readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId, REBOOT_ALERT_CHANNEL_ID: "323456789012345678", REBOOT_ALERT_MINUTES: "5, 60" })).toMatchObject({ channelId: "323456789012345678", leads: [60, 5] });
    expect(() => readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId })).toThrow("STORM_CHANNEL_ID");
    expect(() => readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: "reboot", STORM_CHANNEL_ID: channelId })).toThrow("REBOOT_ALERT_ROLE_ID");
    expect(() => readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId, REBOOT_ALERT_CHANNEL_ID: "x" })).toThrow("REBOOT_ALERT_CHANNEL_ID");
    expect(() => readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, REBOOT_ALERT_MINUTES: "0" })).toThrow("REBOOT_ALERT_MINUTES");
    expect(() => readRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, REBOOT_ALERT_MINUTES: "60,30,15,5" })).toThrow("up to 3");
  });

  it("turns only the alerts off when a setting is wrong", () => {
    expect(safeRebootAlertConfig({ REBOOT_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, REBOOT_SCHEDULE: "soon" })).toBeNull();
  });
});

type FakeMessage = { id: string; author: { id: string }; content: string; components: unknown[]; delete: ReturnType<typeof vi.fn> };

function fakeChannel() {
  const history = new Collection<string, FakeMessage>();
  let next = 0;
  const send = vi.fn().mockImplementation((payload: { content?: string; components?: unknown[] }) => {
    const id = String((next += 1));
    const message: FakeMessage = { id, author: { id: "bot" }, content: payload.content ?? "", components: payload.components ?? [], delete: vi.fn().mockImplementation(() => { history.delete(id); return Promise.resolve(); }) };
    history.set(id, message);
    return Promise.resolve(message);
  });
  const channel = { id: channelId, isSendable: () => true, messages: { fetch: vi.fn().mockImplementation(() => Promise.resolve(history)) }, send };
  return { channel, history, send };
}

describe("reboot alert pings", () => {
  const client = { user: { id: "bot" } } as unknown as Client;
  const config = { roleId, channelId, leads: [30, 5], schedule: DEFAULT_REBOOT_SCHEDULE };
  const reboot = Date.parse("2026-12-13T09:00:00Z");
  const wipeReboot = Date.parse("2026-12-15T09:00:00Z");

  it("pings once per warning time and replaces the earlier ping", async () => {
    const { channel, history, send } = fakeChannel();
    expect(await sendRebootAlertIfDue(client, channel as never, config, reboot - 31 * 60_000)).toBe(false);
    expect(await sendRebootAlertIfDue(client, channel as never, config, reboot - 30 * 60_000)).toBe(true);
    expect(await sendRebootAlertIfDue(client, channel as never, config, reboot - 20 * 60_000)).toBe(false);
    expect(await sendRebootAlertIfDue(client, channel as never, config, reboot - 4 * 60_000)).toBe(true);
    expect(await sendRebootAlertIfDue(client, channel as never, config, reboot - 60_000)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
    expect([...history.values()].map((message) => message.content)).toEqual([buildRebootAlertContent(roleId, reboot, 5, false)]);
    const payload = send.mock.calls[1][0] as { allowedMentions: unknown; components: Array<{ toJSON(): unknown }> };
    expect(payload.allowedMentions).toEqual({ parse: [], roles: [roleId] });
    expect(JSON.stringify(payload.components.map((row) => row.toJSON()))).toContain(REBOOT_ALERT_TOGGLE_ID);
  });

  it("only sends the latest warning when the bot starts late", async () => {
    const { channel, send } = fakeChannel();
    expect(await sendRebootAlertIfDue(client, channel as never, config, reboot - 2 * 60_000)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0][0] as { content: string }).content).toContain("5-minute reboot warning");
  });

  it("tells members the Tuesday reboot wipes the Deep Desert", async () => {
    const { channel, send } = fakeChannel();
    await sendRebootAlertIfDue(client, channel as never, config, wipeReboot - 30 * 60_000);
    const content = (send.mock.calls[0][0] as { content: string }).content;
    expect(content).toContain("Server reboot and Deep Desert wipe");
    expect(content).toContain(`<t:${wipeReboot / 1000}:R>`);
    expect(buildRebootAlertContent(roleId, reboot, 30, false)).toContain("**Server reboot <t:");
  });

  it("leaves storm alerts and other messages alone", async () => {
    const { channel, history } = fakeChannel();
    const storm: FakeMessage = { id: "storm", author: { id: "bot" }, content: `🌪️ <@&${roleId}> **The Coriolis storm arrives <t:1:R>**`, components: [], delete: vi.fn() };
    history.set("storm", storm);
    await sendRebootAlertIfDue(client, channel as never, config, reboot - 30 * 60_000);
    await sendRebootAlertIfDue(client, channel as never, config, reboot - 5 * 60_000);
    expect(storm.delete).not.toHaveBeenCalled();
    expect(history.has("storm")).toBe(true);
  });
});
