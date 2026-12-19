import { describe, expect, it, vi } from "vitest";

import { parseWarningSteps } from "../../../../src/infrastructure/config/warnings.js";
import type { StoredWarning, WarningStorage } from "../../../../src/infrastructure/database/moderation/WarningRepository.js";
import { WarningService } from "../../../../src/modules/moderation/warnings/WarningService.js";

const NOW = Date.UTC(2027, 0, 10, 12);

function storage(before: number): WarningStorage & { add: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> } {
  const warning = (points: number): StoredWarning => ({ id: 7, guildId: "g", userId: "u", moderatorId: "m", points, reason: "Spam", createdAt: new Date(NOW), removedAt: null, removedBy: null });
  return {
    initialize: vi.fn(() => Promise.resolve()),
    add: vi.fn((input: { points: number }) => Promise.resolve({ warning: warning(input.points), before, total: before + input.points })),
    history: vi.fn(() => Promise.resolve({ warnings: [], activePoints: 0, totalCount: 0 })),
    remove: vi.fn(() => Promise.resolve({ ...warning(2), removedAt: new Date(NOW), removedBy: "m" })),
  };
}

function member(id: string, options: { moderatable?: boolean; timedOutUntil?: number | null; timeout?: () => Promise<unknown> } = {}) {
  return {
    id,
    guild: { id: "g", name: "Crimson Skies" },
    user: { username: `user-${id}`, globalName: null },
    moderatable: options.moderatable ?? true,
    communicationDisabledUntilTimestamp: options.timedOutUntil ?? null,
    timeout: vi.fn(options.timeout ?? (() => Promise.resolve())),
  };
}

const setup = (before: number, notify = vi.fn((_member: unknown, _lines: readonly string[]) => { void _member; void _lines; return Promise.resolve(true); })) => {
  const store = storage(before);
  const feed = { recordDirect: vi.fn(() => null) };
  const log = { warn: vi.fn() };
  const service = new WarningService(store, { windowDays: 30, steps: parseWarningSteps("3:60,5:1440") }, feed, notify, log, () => NOW);
  return { store, feed, log, service, notify };
};

describe("warning service", () => {
  it("saves the warning, sends it to the dashboard and DMs the member without a timeout below the first step", async () => {
    const { service, feed, notify } = setup(0);
    const target = member("u");
    const result = await service.warn({ target: target as never, moderator: member("m") as never, points: 2, reason: "Spam", eventId: "900000000000000001" });
    expect(result).toMatchObject({ total: 2, step: null, timeout: null, notified: true });
    expect(target.timeout).not.toHaveBeenCalled();
    expect(feed.recordDirect).toHaveBeenCalledWith(expect.objectContaining({ id: "900000000000000001", action: "warn", targetId: "u", moderatorId: "m", viaBot: true, reason: "2 points (2 in 30 days): Spam" }), "g");
    expect(notify).toHaveBeenCalledWith(target, ["You received a warning in Crimson Skies.", "Reason: Spam", "Warning points: 2 in the last 30 days."]);
  });

  it("times the member out when a warning reaches a step and says so in the DM", async () => {
    const { service, notify } = setup(2);
    const target = member("u");
    const result = await service.warn({ target: target as never, moderator: member("m") as never, points: 1, reason: "Spam", eventId: "1" });
    expect(result).toMatchObject({ total: 3, step: { points: 3, minutes: 60 }, timeout: "applied" });
    expect(target.timeout).toHaveBeenCalledWith(3_600_000, expect.stringContaining("3-point step"));
    expect(notify.mock.calls[0]![1]).toContain("You are timed out for 1 hour.");
  });

  it("never shortens a longer timeout and reports members it can't time out", async () => {
    const longer = member("u", { timedOutUntil: NOW + 2 * 3_600_000 });
    expect((await setup(2).service.warn({ target: longer as never, moderator: member("m") as never, points: 1, reason: "x", eventId: "1" })).timeout).toBe("kept-longer");
    expect(longer.timeout).not.toHaveBeenCalled();
    const owner = member("u", { moderatable: false });
    expect((await setup(2).service.warn({ target: owner as never, moderator: member("m") as never, points: 1, reason: "x", eventId: "1" })).timeout).toBe("not-moderatable");
  });

  it("keeps the warning when Discord refuses the timeout or the DM", async () => {
    const { service, log } = setup(4, vi.fn(() => Promise.reject(new Error("Cannot send messages to this user"))));
    const target = member("u", { timeout: () => Promise.reject(new Error("Missing Permissions")) });
    const result = await service.warn({ target: target as never, moderator: member("m") as never, points: 1, reason: "x", eventId: "1" });
    expect(result).toMatchObject({ total: 5, timeout: "failed", notified: false });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Missing Permissions"));
  });

  it("removes a warning and records the removal on the dashboard", async () => {
    const { service, feed, store } = setup(0);
    const removed = await service.remove("g", 7, member("m") as never, "900000000000000002", null);
    expect(removed?.id).toBe(7);
    expect(store.remove).toHaveBeenCalledWith("g", 7, "m");
    expect(feed.recordDirect).toHaveBeenCalledWith(expect.objectContaining({ id: "900000000000000002", action: "warning-removed", targetId: "u", reason: "Warning #7 (2 points) removed: Spam" }), "g");
    store.remove.mockResolvedValueOnce(null);
    expect(await service.remove("g", 8, member("m") as never, "3", null)).toBeNull();
    expect(feed.recordDirect).toHaveBeenCalledTimes(1);
  });
});
