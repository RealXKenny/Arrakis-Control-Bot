import { describe, expect, it, vi } from "vitest";

import { linkStatusLines, readLinkStatus } from "../../../../src/modules/players/linking/linkStatus.js";

const now = new Date("2027-04-10T12:00:00Z");
const linkedAt = new Date("2027-03-01T08:00:00Z");

function records(record: { linkedAt: Date | null; checkedAt: Date | null } | null = null) {
  return { initialize: vi.fn(), read: vi.fn().mockResolvedValue(record), linked: vi.fn(), checked: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined) };
}

describe("staff link status (#112)", () => {
  it("shows the character, presence, link time and that it was checked just now", async () => {
    const store = records({ linkedAt, checkedAt: null });
    const status = await readLinkStatus("1", {
      readPlayer: () => Promise.resolve({ linked: true, characterName: "Paul_*Atreides*", onlineStatus: "Online" }),
      records: store,
      now: () => now,
    });
    expect(status).toEqual({ state: "linked", characterName: "Paul_*Atreides*", online: true, linkedAt, checkedAt: now });
    expect(store.checked).toHaveBeenCalledWith("1");
    expect(linkStatusLines(status)).toEqual([
      "**Linked character:** Paul\\_\\*Atreides\\* (online)",
      `**Linked since:** <t:${linkedAt.getTime() / 1000}:F>`,
      `**Link last checked:** <t:${now.getTime() / 1000}:R>`,
    ]);
  });

  it("says when the link time was not recorded by the bot", async () => {
    const status = await readLinkStatus("1", { readPlayer: () => Promise.resolve({ linked: true, characterName: "Chani", online: false }), records: null, now: () => now });
    expect(linkStatusLines(status)[0]).toBe("**Linked character:** Chani (offline)");
    expect(linkStatusLines(status)[1]).toContain("Not recorded");
  });

  it("forgets an old link time once the Console reports no link", async () => {
    const store = records({ linkedAt, checkedAt: linkedAt });
    const status = await readLinkStatus("1", { readPlayer: () => Promise.resolve({ linked: false }), records: store, now: () => now });
    expect(status).toEqual({ state: "not-linked", checkedAt: now });
    expect(store.remove).toHaveBeenCalledWith("1");
    expect(linkStatusLines(status)).toEqual(["**Linked character:** Not linked", `**Link last checked:** <t:${now.getTime() / 1000}:R>`]);
  });

  it("falls back to the last check when the Console cannot be read", async () => {
    const store = records({ linkedAt, checkedAt: new Date("2027-04-09T12:00:00Z") });
    const status = await readLinkStatus("1", { readPlayer: () => Promise.reject(new Error("timeout")), records: store, now: () => now });
    expect(status.state).toBe("unavailable");
    expect(store.checked).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
    expect(linkStatusLines(status)).toEqual([
      "**Linked character:** Console unavailable right now",
      `**Linked since:** <t:${linkedAt.getTime() / 1000}:F>`,
      `**Link last checked:** <t:${Date.parse("2027-04-09T12:00:00Z") / 1000}:R>`,
    ]);
  });

  it("still answers when the link record cannot be read", async () => {
    const store = records();
    store.read.mockRejectedValue(new Error("db down"));
    const warn = vi.fn();
    const status = await readLinkStatus("1", { readPlayer: () => Promise.resolve({ linked: true, characterName: "Stilgar" }), records: store, now: () => now, warn });
    expect(status).toMatchObject({ state: "linked", linkedAt: null, online: null });
    expect(warn).toHaveBeenCalled();
  });
});
