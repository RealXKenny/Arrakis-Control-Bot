import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../src/support/access/staffAccess.js", () => ({ canModerateMember: (_actor: unknown, target: { id: string }) => target.id !== "admin" }));

import { groupedAction as warn, timeoutLine } from "../../../../src/command-actions/moderation/warnings/warn.js";
import { groupedAction as warnings, warningLine } from "../../../../src/command-actions/moderation/warnings/warnings.js";
import { groupedAction as unwarn } from "../../../../src/command-actions/moderation/warnings/unwarn.js";

const steps = [{ points: 3, minutes: 60 }, { points: 5, minutes: 1_440 }];

function interaction(options: { target?: string; points?: number | null; service?: unknown; bot?: boolean; warningId?: number } = {}) {
  const service = "service" in options ? options.service : {
    windowDays: 30,
    steps,
    warn: vi.fn(() => Promise.resolve({ warning: { id: 9 }, before: 2, total: 3, step: steps[0], timeout: "applied", notified: true })),
    history: vi.fn(() => Promise.resolve({ activePoints: 3, totalCount: 2, warnings: [] })),
    remove: vi.fn(() => Promise.resolve({ id: 9, points: 1, userId: "member", reason: "Spam" })),
  };
  return {
    id: "900000000000000001",
    user: { id: "staff", tag: "Staff#0001" },
    inGuild: () => true,
    guildId: "guild",
    guild: { id: "guild", ownerId: "owner", members: { fetch: vi.fn((id: string) => Promise.resolve({ id })) } },
    options: {
      getUser: () => ({ id: options.target ?? "member", tag: "Member#0001", bot: options.bot ?? false }),
      getInteger: (name: string) => (name === "points" ? options.points ?? null : options.warningId ?? 9),
      getString: () => " Spam in trade ",
    },
    client: { warnings: service },
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}

const reply = (fake: ReturnType<typeof interaction>): string => JSON.stringify(fake.editReply.mock.calls.at(-1));
const lastReply = (fake: ReturnType<typeof interaction>): unknown => (fake.editReply.mock.calls.at(-1) as unknown[] | undefined)?.[0];

describe("/moderation warn", () => {
  it("warns with one point by default and shows the timeout it applied", async () => {
    const fake = interaction();
    await warn.execute(fake as never);
    const service = fake.client.warnings as { warn: ReturnType<typeof vi.fn> };
    expect(service.warn).toHaveBeenCalledWith(expect.objectContaining({ points: 1, reason: "Spam in trade", eventId: "900000000000000001" }));
    expect(reply(fake)).toContain("Member warned");
    expect(reply(fake)).toContain("1 hour (the 3-point step)");
    expect(lastReply(fake)).toMatchObject({ allowedMentions: { parse: [] } });
  });

  it("refuses members the staff member can't moderate, bots and a missing database", async () => {
    for (const fake of [interaction({ target: "admin" }), interaction({ bot: true })]) {
      await warn.execute(fake as never);
      expect(reply(fake)).toContain("Unable to warn");
    }
    const noDb = interaction({ service: undefined });
    await warn.execute(noDb as never);
    expect(reply(noDb)).toContain("DATABASE_URL");
  });

  it("describes every timeout outcome and the next step", () => {
    const base = { warning: { id: 1 }, before: 0, total: 1, notified: true } as never;
    expect(timeoutLine({ ...(base as object), step: null, timeout: null } as never, steps)).toContain("at 3 points (1 hour)");
    expect(timeoutLine({ ...(base as object), total: 6, step: null, timeout: null } as never, steps)).toContain("past the last step");
    expect(timeoutLine({ ...(base as object), step: steps[1], timeout: "kept-longer" } as never, steps)).toContain("longer timeout");
    expect(timeoutLine({ ...(base as object), step: steps[1], timeout: "not-moderatable" } as never, steps)).toContain("can't time");
    expect(timeoutLine({ ...(base as object), step: steps[1], timeout: "failed" } as never, steps)).toContain("by hand");
  });
});

describe("/moderation warnings and unwarn", () => {
  it("shows the points that count now, privately", async () => {
    const fake = interaction();
    await warnings.execute(fake as never);
    expect(fake.deferReply).toHaveBeenCalledWith({ flags: expect.any(Number) });
    expect(reply(fake)).toContain("Points counting now:** 3");
    expect(reply(fake)).toContain("No warnings yet.");
  });

  it("marks removed and expired warnings in the history", () => {
    const warning = { id: 4, points: 2, createdAt: new Date(Date.UTC(2026, 11, 1)), moderatorId: "m", reason: "Spam", removedAt: null } as never;
    expect(warningLine(warning, Date.UTC(2026, 10, 1))).toMatch(/^- #4 · 2 pt/);
    expect(warningLine(warning, Date.UTC(2026, 11, 2))).toContain("(expired)");
    expect(warningLine({ ...(warning as object), removedAt: new Date() } as never, 0)).toContain("~~");
  });

  it("removes a warning by number and says when there is none", async () => {
    const fake = interaction();
    await unwarn.execute(fake as never);
    expect(fake.editReply).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringContaining("Removed warning #9") }));
    const service = fake.client.warnings as { remove: ReturnType<typeof vi.fn> };
    service.remove.mockResolvedValueOnce(null);
    await unwarn.execute(fake as never);
    expect(fake.editReply).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringContaining("already removed") }));
  });
});
