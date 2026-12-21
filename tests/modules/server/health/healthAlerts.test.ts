import { Collection, type Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { buildEscalationNote, buildHealthAlert, buildHealthRecovery, createHealthMonitor, HealthTracker, inRebootWindow, openAlertsFromHistory, openKeysFromHistory, safeHealthAlertConfig, type HealthReader } from "../../../../src/modules/server/health/healthAlerts.js";
import { findHealthIssues, newestBackupAt, readHealthAlertConfig, type HealthAlertConfig } from "../../../../src/modules/server/health/healthChecks.js";
import { DEFAULT_REBOOT_SCHEDULE } from "../../../../src/modules/world/reboots/rebootSchedule.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const channelId = "123456789012345678";
const roleId = "223456789012345678";
const MINUTE = 60_000;
// Noon Eastern, far from the 4 AM reboot.
const NOON = Date.parse("2026-12-12T17:00:00Z");

const config = (overrides: Partial<HealthAlertConfig> = {}): HealthAlertConfig => ({
  channelId, roleId, cpuPercent: 90, memoryPercent: 90, diskPercent: 90, backupHours: 26, downMinutes: 4, loadMinutes: 10,
  ignoredServices: new Set(), rebootQuietMinutes: 20, schedule: DEFAULT_REBOOT_SCHEDULE, escalateMinutes: 15, escalateUserIds: [], ...overrides,
});

const READY = { stdout: "=== Dune status ===\nOverall: READY\n=== Game servers ===\nSurvival_1  READY  2h" };
const NOT_READY = { stdout: "=== Dune status ===\nOverall: DEGRADED\n=== Game servers ===\nSurvival_1  READY  2h\nDeepDesert_1  NOT_READY  -" };
const SERVICES_UP = { stdout: "NAMES  STATUS  PORTS\ndune-game  Up 2 hours  7777/udp\ndune-db  Up 2 hours (healthy)" };
const SERVICES_DOWN = { stdout: "NAMES  STATUS  PORTS\ndune-game  Exited (1) 3 minutes ago\ndune-db  Up 2 hours (healthy)" };
const CALM = { cpuPercent: 35, memory: { percent: 50 }, disk: { percent: 40 } };

describe("health alert settings", () => {
  it("is off without a channel and validates every setting", () => {
    expect(readHealthAlertConfig({})).toBeNull();
    expect(readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId })).toMatchObject({ channelId, roleId: null, cpuPercent: 90, memoryPercent: 90, diskPercent: 90, backupHours: 26, downMinutes: 4, loadMinutes: 10, rebootQuietMinutes: 20 });
    const custom = readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_ROLE_ID: roleId, HEALTH_ALERT_CPU_PERCENT: "80", HEALTH_ALERT_BACKUP_HOURS: "0", HEALTH_ALERT_IGNORE_SERVICES: "Dune-Setup, migrate" });
    expect(custom).toMatchObject({ roleId, cpuPercent: 80, backupHours: 0 });
    expect([...(custom?.ignoredServices ?? [])]).toEqual(["dune-setup", "migrate"]);
    expect(() => readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: "alerts" })).toThrow("HEALTH_ALERT_CHANNEL_ID");
    expect(() => readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_ROLE_ID: "staff" })).toThrow("HEALTH_ALERT_ROLE_ID");
    expect(() => readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_CPU_PERCENT: "120" })).toThrow("HEALTH_ALERT_CPU_PERCENT");
    expect(() => readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_DOWN_MINUTES: "2.5" })).toThrow("HEALTH_ALERT_DOWN_MINUTES");
  });

  it("turns only the health alerts off when a setting is wrong", () => {
    expect(safeHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_DISK_PERCENT: "lots" })).toBeNull();
  });
});

describe("health checks", () => {
  it("finds nothing on a healthy server", () => {
    expect(findHealthIssues({ status: READY, services: SERVICES_UP, performance: CALM }, config(), NOON).issues).toEqual([]);
  });

  it("reports a server that is not ready with the maps that are down", () => {
    const [issue] = findHealthIssues({ status: NOT_READY }, config(), NOON).issues;
    expect(issue).toMatchObject({ key: "server", sustainMs: 4 * MINUTE });
    expect(issue?.detail).toContain("DEGRADED");
    expect(issue?.detail).toContain("DeepDesert_1 NOT_READY");
  });

  it("does not treat an unreadable status as an outage", () => {
    expect(findHealthIssues({ status: { stdout: "garbage" } }, config(), NOON).issues).toEqual([]);
  });

  it("reports stopped services and skips ignored ones", () => {
    expect(findHealthIssues({ services: SERVICES_DOWN }, config(), NOON).issues.map((issue) => issue.key)).toEqual(["service:dune-game"]);
    expect(findHealthIssues({ services: SERVICES_DOWN }, config({ ignoredServices: new Set(["dune-game"]) }), NOON).issues).toEqual([]);
    const unhealthy = { stdout: "NAMES  STATUS\ndune-db  Up 2 hours (unhealthy)\ndune-gw  Restarting (1) 5 seconds ago" };
    expect(findHealthIssues({ services: unhealthy }, config(), NOON).issues.map((issue) => issue.key)).toEqual(["service:dune-db", "service:dune-gw"]);
  });

  it("reports CPU, memory and disk at or above their limits", () => {
    const busy = { cpuPercent: 95.25, memory: { percent: 90 }, disk: { percent: 97 } };
    const issues = findHealthIssues({ performance: busy }, config(), NOON).issues;
    expect(issues.map((issue) => [issue.key, issue.sustainMs])).toEqual([["cpu", 10 * MINUTE], ["memory", 10 * MINUTE], ["disk", 0]]);
    expect(issues[0]?.detail).toContain("95.3%");
    expect(findHealthIssues({ performance: busy }, config({ cpuPercent: 96, memoryPercent: 91, diskPercent: 98 }), NOON).issues).toEqual([]);
  });

  it("reports the Console as down only when every live read failed", () => {
    expect(findHealthIssues({}, config(), NOON).issues.map((issue) => issue.key)).toEqual(["console"]);
    expect(findHealthIssues({ performance: CALM }, config(), NOON).issues).toEqual([]);
  });

  it("reads the newest backup from every known list shape", () => {
    expect(newestBackupAt({ stdout: "=== Backups ===\n2026-12-11 04:00:00 runtime/backups/db/a.backup\n2026-12-12 04:00:00 runtime/backups/db/b.backup" })).toBe(Date.parse("2026-12-12T04:00:00Z"));
    expect(newestBackupAt([{ name: "a", createdAt: "2026-12-12T01:00:00Z" }, { name: "b", createdAt: "2026-12-10T01:00:00Z" }])).toBe(Date.parse("2026-12-12T01:00:00Z"));
    expect(newestBackupAt({ backups: [{ timestamp: 1_765_500_000 }] })).toBe(1_765_500_000_000);
    expect(newestBackupAt({ backups: [] })).toBeNull();
    expect(newestBackupAt("nope")).toBeNull();
  });

  it("reports overdue backups only past the limit, and never when the check is off", () => {
    const old = { stdout: "2026-12-11 08:00:00 runtime/backups/db/a.backup" };
    expect(findHealthIssues({ backups: old, performance: CALM }, config(), NOON).issues.map((issue) => issue.key)).toEqual(["backup"]);
    expect(findHealthIssues({ backups: old, performance: CALM }, config({ backupHours: 48 }), NOON).issues).toEqual([]);
    expect(findHealthIssues({ backups: old, performance: CALM }, config({ backupHours: 0 }), NOON).issues).toEqual([]);
    expect(findHealthIssues({ backups: { backups: [] }, performance: CALM }, config(), NOON).issues).toEqual([]);
  });
});

describe("health tracker", () => {
  it("pings only after an issue lasts, once, and recovers once", () => {
    const tracker = new HealthTracker();
    const down = { status: NOT_READY, services: SERVICES_UP, performance: CALM };
    expect(tracker.step(down, config(), NOON).fired).toEqual([]);
    expect(tracker.step(down, config(), NOON + 3 * MINUTE).fired).toEqual([]);
    expect(tracker.step(down, config(), NOON + 4 * MINUTE).fired.map((issue) => issue.key)).toEqual(["server"]);
    expect(tracker.step(down, config(), NOON + 5 * MINUTE).fired).toEqual([]);
    const up = tracker.step({ status: READY, services: SERVICES_UP, performance: CALM }, config(), NOON + 6 * MINUTE);
    expect(up.cleared.map((issue) => issue.key)).toEqual(["server"]);
    expect(tracker.openKeys).toEqual([]);
  });

  it("forgets a short blip without pinging", () => {
    const tracker = new HealthTracker();
    tracker.step({ performance: { cpuPercent: 99 } }, config(), NOON);
    tracker.step({ performance: CALM }, config(), NOON + MINUTE);
    expect(tracker.step({ performance: { cpuPercent: 99 } }, config(), NOON + 10 * MINUTE).fired).toEqual([]);
    expect(tracker.step({ performance: { cpuPercent: 99 } }, config(), NOON + 20 * MINUTE).fired.map((issue) => issue.key)).toEqual(["cpu"]);
  });

  it("never announces a recovery from a read that failed", () => {
    const tracker = new HealthTracker();
    tracker.step({ services: SERVICES_DOWN, status: READY }, config({ downMinutes: 0 }), NOON);
    expect(tracker.openKeys).toEqual(["service:dune-game"]);
    expect(tracker.step({ status: READY }, config({ downMinutes: 0 }), NOON + MINUTE).cleared).toEqual([]);
    expect(tracker.step({ services: SERVICES_UP }, config({ downMinutes: 0 }), NOON + 2 * MINUTE).cleared.map((issue) => issue.key)).toEqual(["service:dune-game"]);
  });

  it("keeps restored alerts open without pinging again", () => {
    const tracker = new HealthTracker();
    tracker.restore(["disk", "service:dune-game"]);
    const result = tracker.step({ performance: { cpuPercent: 10, disk: { percent: 95 } }, services: SERVICES_UP }, config(), NOON);
    expect(result.fired).toEqual([]);
    expect(result.cleared.map((issue) => issue.key)).toEqual(["service:dune-game"]);
    expect(tracker.openKeys).toEqual(["disk"]);
  });
});

describe("health alert messages", () => {
  it("pings the role, lists every issue and records the open keys", () => {
    const { issues } = findHealthIssues({ services: SERVICES_DOWN, performance: { disk: { percent: 95 } } }, config(), NOON);
    const content = buildHealthAlert(issues, roleId);
    expect(content.startsWith(`🚨 <@&${roleId}> **Server health alert**`)).toBe(true);
    expect(content).toContain("`dune-game` is `Exited (1) 3 minutes ago`");
    expect(content.endsWith("-# health-open: service:dune-game disk")).toBe(true);
    expect(buildHealthAlert(issues, null)).not.toContain("<@&");
    expect(content.length).toBeLessThanOrEqual(2_000);
  });

  it("rebuilds the open set from the channel history", () => {
    const alert = buildHealthAlert(findHealthIssues({ services: SERVICES_DOWN, performance: { disk: { percent: 95 } } }, config(), NOON).issues, roleId);
    const recovery = buildHealthRecovery(findHealthIssues({ services: SERVICES_DOWN }, config(), NOON).issues);
    expect([...openKeysFromHistory([alert, "unrelated", recovery])]).toEqual(["disk"]);
  });

  it("stays quiet from the daily reboot until the quiet window ends", () => {
    const reboot = Date.parse("2026-12-13T09:00:00Z");
    expect(inRebootWindow(reboot - MINUTE, config())).toBe(false);
    expect(inRebootWindow(reboot + 10 * MINUTE, config())).toBe(true);
    expect(inRebootWindow(reboot + 19 * MINUTE, config())).toBe(true);
    expect(inRebootWindow(reboot + 20 * MINUTE, config())).toBe(false);
    expect(inRebootWindow(reboot + MINUTE, config({ rebootQuietMinutes: 0 }))).toBe(false);
  });
});

type FakeMessage = { id: string; author: { id: string }; content: string; createdTimestamp: number; url?: string };

const OWNER = "923456789012345678";

function fakeClient(history: Collection<string, FakeMessage>, options: { dmFails?: boolean } = {}) {
  const send = vi.fn().mockImplementation((payload: { content: string }) => {
    const id = String(history.size + 1);
    const message = { id, author: { id: "bot" }, content: payload.content, createdTimestamp: Number(id), url: `https://discord.com/channels/g/c/${id}` };
    history.set(id, message);
    return Promise.resolve(message);
  });
  const dm = vi.fn((payload: { content: string }) => (options.dmFails ? Promise.reject(new Error("Cannot send messages to this user")) : Promise.resolve(payload)));
  const channel = { isSendable: () => true, guild: { ownerId: OWNER }, messages: { fetch: vi.fn().mockResolvedValue(history) }, send };
  const client = {
    user: { id: "bot" },
    channels: { fetch: vi.fn().mockResolvedValue(channel) },
    users: { fetch: vi.fn((id: string) => Promise.resolve({ id, send: dm })) },
  } as unknown as Client;
  return { client, send, dm };
}

function reader(sample: { status?: unknown; services?: unknown; performance?: unknown; backups?: unknown }): HealthReader {
  const read = (value: unknown) => () => (value === undefined ? Promise.reject(new Error("timeout")) : Promise.resolve(value));
  return { status: read(sample.status), services: read(sample.services), performance: read(sample.performance), backups: read(sample.backups) };
}

describe("health monitor", () => {
  it("posts one alert with a role-only mention and one recovery", async () => {
    const history = new Collection<string, FakeMessage>();
    const { client, send } = fakeClient(history);
    const live = { status: READY, services: SERVICES_DOWN, performance: CALM };
    const check = createHealthMonitor(client, config({ downMinutes: 0 }), { ...reader(live), services: () => Promise.resolve(live.services) });
    await check(NOON);
    await check(NOON + MINUTE);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ allowedMentions: { parse: [], roles: [roleId] } });
    live.services = SERVICES_UP;
    await check(NOON + 2 * MINUTE);
    expect(send).toHaveBeenCalledTimes(2);
    expect(String((send.mock.calls[1]?.[0] as { content: string }).content)).toContain("Server health recovered");
  });

  it("does not ping again after a restart while the issue is still open", async () => {
    const history = new Collection<string, FakeMessage>();
    history.set("1", { id: "1", author: { id: "bot" }, content: buildHealthAlert(findHealthIssues({ services: SERVICES_DOWN }, config(), NOON).issues, roleId), createdTimestamp: NOON - MINUTE });
    const { client, send } = fakeClient(history);
    await createHealthMonitor(client, config({ downMinutes: 0 }), reader({ status: READY, services: SERVICES_DOWN, performance: CALM }))(NOON);
    expect(send).not.toHaveBeenCalled();
  });

  it("reads nothing during the reboot window", async () => {
    const { client, send } = fakeClient(new Collection());
    const status = vi.fn().mockResolvedValue(NOT_READY);
    await createHealthMonitor(client, config({ downMinutes: 0 }), { ...reader({}), status })(Date.parse("2026-12-13T09:05:00Z"));
    expect(status).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("health alert escalation (#66)", () => {
  it("reads the escalation settings", () => {
    expect(readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId })).toMatchObject({ escalateMinutes: 15, escalateUserIds: [] });
    expect(readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_ESCALATE_MINUTES: "0", HEALTH_ALERT_ESCALATE_USER_IDS: `${OWNER}, ${roleId}` })).toMatchObject({ escalateMinutes: 0, escalateUserIds: [OWNER, roleId] });
    expect(() => readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_ESCALATE_MINUTES: "2000" })).toThrow("HEALTH_ALERT_ESCALATE_MINUTES");
    expect(() => readHealthAlertConfig({ HEALTH_ALERT_CHANNEL_ID: channelId, HEALTH_ALERT_ESCALATE_USER_IDS: "owner" })).toThrow("HEALTH_ALERT_ESCALATE_USER_IDS");
  });

  it("DMs the server owner once when an alert is still open after 15 minutes, and again when it clears", async () => {
    const { client, send, dm } = fakeClient(new Collection());
    const live = { status: READY, services: SERVICES_DOWN, performance: CALM };
    const check = createHealthMonitor(client, config({ downMinutes: 0 }), { ...reader(live), services: () => Promise.resolve(live.services) });
    await check(NOON);
    await check(NOON + 14 * MINUTE);
    expect(dm).not.toHaveBeenCalled();
    await check(NOON + 15 * MINUTE);
    await check(NOON + 16 * MINUTE);
    expect(client.users.fetch).toHaveBeenCalledWith(OWNER);
    expect(dm).toHaveBeenCalledTimes(1);
    const dmText = String((dm.mock.calls[0]![0]).content);
    expect(dmText).toContain("Server health alert still open");
    expect(dmText).toContain("Open the alert: https://discord.com/channels/g/c/1");
    const note = String((send.mock.calls[1]![0] as { content: string }).content);
    expect(note).toContain("Still open after 15 minutes");
    expect(note).toContain(`Sent a DM to <@${OWNER}>`);
    expect(note).toContain("-# health-escalated: ");
    live.services = SERVICES_UP;
    await check(NOON + 20 * MINUTE);
    const recovery = String((send.mock.calls[2]![0] as { content: string }).content);
    expect(recovery).toContain("Server health recovered");
    expect(recovery).toContain("([alert](https://discord.com/channels/g/c/1))");
    expect(dm).toHaveBeenCalledTimes(2);
    expect(String((dm.mock.calls[1]![0]).content)).toContain("Server health recovered");
  });

  it("doesn't escalate again after a restart, and still links the recovery to the alert", async () => {
    const history = new Collection<string, FakeMessage>();
    const issues = findHealthIssues({ services: SERVICES_DOWN }, config(), NOON).issues;
    history.set("1", { id: "1", author: { id: "bot" }, content: buildHealthAlert(issues, roleId), createdTimestamp: NOON - 40 * MINUTE, url: "https://discord.com/channels/g/c/1" });
    history.set("2", { id: "2", author: { id: "bot" }, content: buildEscalationNote(issues, 15, [OWNER], false), createdTimestamp: NOON - 20 * MINUTE });
    const { client, send, dm } = fakeClient(history);
    const live = { status: READY, services: SERVICES_DOWN, performance: CALM };
    const check = createHealthMonitor(client, config({ downMinutes: 0 }), { ...reader(live), services: () => Promise.resolve(live.services) });
    await check(NOON);
    expect(send).not.toHaveBeenCalled();
    live.services = SERVICES_UP;
    await check(NOON + MINUTE);
    expect(String((send.mock.calls[0]![0] as { content: string }).content)).toContain("([alert](https://discord.com/channels/g/c/1))");
    expect(dm).toHaveBeenCalledTimes(1);
  });

  it("escalates an alert restored after a restart once its time is up, from when it was posted", async () => {
    const history = new Collection<string, FakeMessage>();
    history.set("1", { id: "1", author: { id: "bot" }, content: buildHealthAlert(findHealthIssues({ services: SERVICES_DOWN }, config(), NOON).issues, roleId), createdTimestamp: NOON - 20 * MINUTE, url: "https://discord.com/channels/g/c/1" });
    const { client, dm } = fakeClient(history);
    await createHealthMonitor(client, config({ downMinutes: 0 }), reader({ status: READY, services: SERVICES_DOWN, performance: CALM }))(NOON);
    expect(dm).toHaveBeenCalledTimes(1);
  });

  it("notes in the channel when no DM could be sent, and never retries every minute", async () => {
    const { client, send, dm } = fakeClient(new Collection(), { dmFails: true });
    const check = createHealthMonitor(client, config({ downMinutes: 0, escalateUserIds: [OWNER] }), reader({ status: READY, services: SERVICES_DOWN, performance: CALM }));
    await check(NOON);
    await check(NOON + 15 * MINUTE);
    await check(NOON + 16 * MINUTE);
    expect(dm).toHaveBeenCalledTimes(1);
    expect(String((send.mock.calls[1]![0] as { content: string }).content)).toContain("No DM could be sent");
  });

  it("never escalates with HEALTH_ALERT_ESCALATE_MINUTES=0", async () => {
    const { client, dm } = fakeClient(new Collection());
    const check = createHealthMonitor(client, config({ downMinutes: 0, escalateMinutes: 0 }), reader({ status: READY, services: SERVICES_DOWN, performance: CALM }));
    await check(NOON);
    await check(NOON + 60 * MINUTE);
    expect(dm).not.toHaveBeenCalled();
  });

  it("writes the owner's DM in their language", () => {
    for (const line of ["## Server health alert still open", "These problems have lasted more than 15 minutes:", "Open the alert: https://discord.com/channels/g/c/1", "## Server health recovered"]) {
      expect(translate("de", line), line).not.toBe(line);
    }
  });

  it("reads open, escalated and cleared alerts back from the channel", () => {
    const open = openAlertsFromHistory([
      { content: "x\n-# health-open: a b", url: "u1", createdAt: 5 },
      { content: "y\n-# health-escalated: a", url: "u2", createdAt: 6 },
      { content: "z\n-# health-clear: b", url: "u3", createdAt: 7 },
    ]);
    expect([...open.entries()]).toEqual([["a", { url: "u1", at: 5, escalated: true }]]);
  });
});
