import { describe, expect, it, vi } from "vitest";

import type { CrowdAlertKind, CrowdAlertSettings, CrowdAlertStorage } from "../../../../src/infrastructure/database/players/CrowdAlertRepository.js";
import { ALERT_GAP_MS, alertText, createCrowdAlertTick, settingsText } from "../../../../src/modules/players/crowd-alerts/crowdAlerts.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const GUILD = "100000000000000001";

/** In-memory storage with the same crossing and once-a-day rules as the PostgreSQL claim. */
function memoryStorage(): CrowdAlertStorage & { rows: Map<string, CrowdAlertSettings> } {
  const rows = new Map<string, CrowdAlertSettings>();
  return {
    rows,
    initialize: () => Promise.resolve(),
    get: (_guild, user) => Promise.resolve(rows.get(user) ?? null),
    set: (_guild, user, kind, players) => {
      const row = { ...(rows.get(user) ?? { quietAt: null, busyAt: null, lastAlertAt: null }) };
      if (kind === "quiet") row.quietAt = players; else row.busyAt = players;
      if (row.quietAt === null && row.busyAt === null) { rows.delete(user); return Promise.resolve(null); }
      rows.set(user, row);
      return Promise.resolve(row);
    },
    clear: (_guild, user) => { rows.delete(user); return Promise.resolve(); },
    hasAny: () => Promise.resolve(rows.size > 0),
    claim: (_guild, previous, current, since, now) => {
      const claimed: { userId: string; kind: CrowdAlertKind; threshold: number }[] = [];
      for (const [userId, row] of rows) {
        if (row.lastAlertAt && row.lastAlertAt >= since) continue;
        const quiet = row.quietAt !== null && previous > row.quietAt && current <= row.quietAt;
        const busy = row.busyAt !== null && previous < row.busyAt && current >= row.busyAt;
        if (!quiet && !busy) continue;
        row.lastAlertAt = now;
        claimed.push({ userId, kind: quiet ? "quiet" : "busy", threshold: quiet ? row.quietAt! : row.busyAt! });
      }
      return Promise.resolve(claimed);
    },
  };
}

function setup(counts: number[]) {
  const storage = memoryStorage();
  let time = Date.parse("2027-06-10T12:00:00.000Z");
  const readOnline = vi.fn(() => {
    const next = counts.shift();
    return next === undefined ? Promise.reject(new Error("Console down")) : Promise.resolve(next);
  });
  const sendDm = vi.fn<(user: string, kind: CrowdAlertKind, online: number) => Promise<void>>(() => Promise.resolve());
  const tick = createCrowdAlertTick({ storage, guildId: GUILD, readOnline, sendDm, log: { debug: vi.fn() }, now: () => time });
  return { storage, tick, readOnline, sendDm, advance: (ms: number) => { time += ms; } };
}

describe("server busy and quiet alerts (#137)", () => {
  it("skips the Console while nobody has an alert", async () => {
    const { tick, readOnline } = setup([10]);
    expect(await tick()).toBe(0);
    expect(readOnline).not.toHaveBeenCalled();
  });

  it("alerts only when the count crosses the member's number, never on the first read", async () => {
    const { storage, tick, sendDm } = setup([20, 12, 8, 5, 30]);
    await storage.set(GUILD, "quiet-member", "quiet", 10);
    await storage.set(GUILD, "busy-member", "busy", 25);
    expect(await tick()).toBe(0); // 20: primes
    expect(await tick()).toBe(0); // 12: still above 10
    expect(await tick()).toBe(1); // 8: crossed down
    expect(sendDm).toHaveBeenLastCalledWith("quiet-member", "quiet", 8);
    expect(await tick()).toBe(0); // 5: stays quiet, no new crossing
    expect(await tick()).toBe(1); // 30: busy member crosses up
    expect(sendDm).toHaveBeenLastCalledWith("busy-member", "busy", 30);
  });

  it("sends at most one alert per member per day", async () => {
    const { storage, tick, sendDm, advance } = setup([20, 5, 20, 5, 20, 5]);
    await storage.set(GUILD, "member", "quiet", 10);
    await tick();
    expect(await tick()).toBe(1);
    await tick();
    advance(60 * 60_000);
    expect(await tick()).toBe(0); // second crossing within 24 hours
    await tick();
    advance(ALERT_GAP_MS);
    expect(await tick()).toBe(1);
    expect(sendDm).toHaveBeenCalledTimes(2);
  });

  it("keeps the last count through a failed read and does not retry a failed DM", async () => {
    const { storage, tick } = setup([20]);
    await storage.set(GUILD, "member", "quiet", 10);
    await tick();
    await expect(tick()).rejects.toThrow("Console down");
    const again = setup([20, 5]);
    await again.storage.set(GUILD, "member", "quiet", 10);
    again.sendDm.mockRejectedValueOnce(new Error("Cannot send messages to this user"));
    await again.tick();
    expect(await again.tick()).toBe(1);
    expect(again.storage.rows.get("member")!.lastAlertAt).not.toBeNull();
  });

  it("forgets the last count when the last alert is turned off", async () => {
    const { storage, tick, readOnline } = setup([20, 5]);
    await storage.set(GUILD, "member", "quiet", 10);
    await tick();
    await storage.clear(GUILD, "member");
    await tick();
    await storage.set(GUILD, "member", "quiet", 10);
    expect(await tick()).toBe(0); // 5 primes again instead of comparing with the old 20
    expect(readOnline).toHaveBeenCalledTimes(2);
  });

  it("writes the settings and the DM, translated line by line", () => {
    expect(settingsText(null)).toContain("/crowd-alerts quiet");
    const text = settingsText({ quietAt: 10, busyAt: 40, lastAlertAt: null });
    expect(text).toContain("Quiet alert: a DM when 10 or fewer players are online.");
    expect(text).toContain("Busy alert: a DM when 40 or more players are online.");
    expect(translate("de", alertText("quiet", 8, 60))).toBe("🌙 Der Server ist ruhig: ein guter Zeitpunkt zum Beitreten.\n8 von 60 Spielern sind online.\n-# Ändere diese Benachrichtigungen oder schalte sie mit /crowd-alerts aus.");
    expect(translate("fr", text)).toContain("Alerte calme : un MP quand 10 joueurs ou moins sont en ligne.");
    expect(alertText("busy", 45, 60)).toContain("🔥 The server is busy.");
  });
});
