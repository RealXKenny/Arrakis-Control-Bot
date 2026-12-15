import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatOfflineAlert, PresenceAlertService } from "../../../../src/modules/administration/presence-alerts/PresenceAlertService.js";

const WATCHED = "100000000000000001";
const OTHER = "100000000000000002";
const OWNER = "100000000000000003";
const GUILD = "200000000000000001";

function setup(overrides: { recipients?: string[]; minutes?: number; sendDm?: (id: string, content: string) => Promise<void> } = {}) {
  const sent: Array<{ to: string; content: string }> = [];
  const warn = vi.fn();
  const service = new PresenceAlertService(
    { watchedUserIds: [WATCHED], recipientUserIds: overrides.recipients ?? [], offlineMinutes: overrides.minutes ?? 2 },
    {
      guildId: GUILD,
      sendDm: overrides.sendDm ?? ((to, content) => { sent.push({ to, content }); return Promise.resolve(); }),
      languageFor: () => Promise.resolve("en"),
      info: vi.fn(),
      warn,
    },
  );
  const update = (status: string, userId = WATCHED, guildId: string | null = GUILD) => service.handle({ userId, guildId, status, username: "kenny" });
  return { service, sent, warn, update };
}

describe("offline alerts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T03:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("DMs the watched account once it has stayed offline for the wait", async () => {
    const { sent, update } = setup();
    update("online");
    update("offline");
    await vi.advanceTimersByTimeAsync(119_000);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(WATCHED);
    expect(sent[0]!.content).toContain(`**kenny** (<@${WATCHED}>) went offline <t:${Date.parse("2026-12-15T03:00:00Z") / 1000}:R>.`);
  });

  it("sends nothing for a short drop", async () => {
    const { sent, update } = setup();
    update("offline");
    await vi.advanceTimersByTimeAsync(60_000);
    update("idle");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toEqual([]);
  });

  it("sends one DM per offline period and again after the account came back", async () => {
    const { sent, update } = setup();
    update("offline");
    update("offline");
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    update("offline");
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(sent).toHaveLength(1);
    update("dnd");
    update("invisible");
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(sent).toHaveLength(2);
  });

  it("sends to the configured recipients, at once with a zero wait, and ignores other accounts and servers", async () => {
    const { sent, update } = setup({ recipients: [OWNER, OTHER], minutes: 0 });
    update("offline", OTHER);
    update("offline", WATCHED, "200000000000000009");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([]);
    update("offline");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((dm) => dm.to)).toEqual([OWNER, OTHER]);
  });

  it("keeps going when one recipient refuses DMs", async () => {
    const delivered: string[] = [];
    const { warn, update } = setup({
      recipients: [OWNER, OTHER],
      sendDm: (to) => (to === OWNER ? Promise.reject(new Error("Cannot send messages to this user")) : (delivered.push(to), Promise.resolve())),
    });
    update("offline");
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(delivered).toEqual([OTHER]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("sends nothing after stop", async () => {
    const { service, sent, update } = setup();
    update("offline");
    service.stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    update("online");
    update("offline");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(sent).toEqual([]);
  });

  it("writes the DM in the recipient's language and escapes the name", () => {
    expect(formatOfflineAlert(WATCHED, "a_b*", 60_000, 2)).toBe(
      `**a\\_b\\*** (<@${WATCHED}>) went offline <t:60:R>.\n-# Offline alert: you get one message each time this account stays offline for 2 minutes or more.`,
    );
    expect(formatOfflineAlert(WATCHED, null, 60_000, 5, "de")).toBe(
      `<@${WATCHED}> ist <t:60:R> offline gegangen.\n-# Offline-Hinweis: Du bekommst jedes Mal eine Nachricht, wenn dieses Konto 5 Minuten oder länger offline bleibt.`,
    );
  });
});
