import { describe, expect, it, vi } from "vitest";

import { groupedAction } from "../../../../src/command-actions/moderation/raid/raid.js";

function interaction(options: { action: string; permissions?: boolean; service?: Record<string, unknown> | null; member?: string | null }) {
  return {
    inGuild: () => true,
    guild: { id: "guild" },
    user: { id: "mod" },
    client: { raidMode: options.service === null ? undefined : options.service },
    memberPermissions: { has: () => options.permissions ?? true },
    options: {
      getString: (name: string) => (name === "action" ? options.action : null),
      getInteger: () => null,
      getBoolean: () => null,
      getChannel: () => null,
      getUser: () => (options.member ? { id: options.member } : null),
    },
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}

const reply = (fake: ReturnType<typeof interaction>): string => JSON.stringify(fake.editReply.mock.calls.at(-1));

describe("/moderation raid (#79)", () => {
  it("checks Manage Channels at execution before changing anything", async () => {
    const start = vi.fn();
    const fake = interaction({ action: "on", permissions: false, service: { start } });
    await groupedAction.execute(fake as never);
    expect(start).not.toHaveBeenCalled();
    expect(reply(fake)).toContain("Manage Channels");
    expect(fake.deferReply).toHaveBeenCalledWith({ flags: expect.any(Number) as number });
  });

  it("turns raid mode on with safe defaults and reports what it did", async () => {
    const start = vi.fn().mockResolvedValue({ kind: "started", state: { slowmodeSeconds: 30 }, slowed: 4, alreadySlow: 1, notManageable: 0, failed: [], invites: "paused", statusPosted: true, holdKind: "role" });
    const fake = interaction({ action: "on", service: { start } });
    await groupedAction.execute(fake as never);
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: "guild" }), expect.objectContaining({ startedBy: "mod", slowmodeSeconds: 30, pauseInvites: true, holdJoins: true, reviewChannelId: null }));
    expect(reply(fake)).toContain("Raid mode is on");
    expect(reply(fake)).toContain("4 channels");
  });

  it("says when raid mode is off or needs the database", async () => {
    const off = interaction({ action: "status", service: { status: () => null } });
    await groupedAction.execute(off as never);
    expect(reply(off)).toContain("Raid mode is off.");
    const missing = interaction({ action: "status", service: null });
    await groupedAction.execute(missing as never);
    expect(reply(missing)).toContain("database");
  });

  it("asks for the member before letting anyone in", async () => {
    const admit = vi.fn();
    const fake = interaction({ action: "admit", service: { admit } });
    await groupedAction.execute(fake as never);
    expect(admit).not.toHaveBeenCalled();
    expect(reply(fake)).toContain("member");
  });
});
