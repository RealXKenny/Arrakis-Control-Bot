import { MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import type { DmFallbackStorage } from "../../../../src/infrastructure/database/members/DmFallbackRepository.js";
import {
  DM_FALLBACK_ANSWERS,
  DmFallbackService,
  NOTICE_WINDOW_MS,
  dmFallbackNotice,
  isDmClosedError,
  loadDmFallbackChannel,
  parseDmFallbackOffId,
  parseDmFallbackSetId,
  type DmFallbackDeps,
} from "../../../../src/modules/community/dm-fallback/dmFallback.js";
import { pressDmFallbackButton } from "../../../../src/modules/community/dm-fallback/dmFallbackActions.js";

const USER = "111111111111111111";
const OTHER = "222222222222222222";
const CHANNEL = "333333333333333333";
const closed = Object.assign(new Error("Cannot send messages to this user"), { code: 50007 });

/** In-memory storage with the same claim rule as the SQL: on, and no notice since `since`. */
function memoryStorage(): DmFallbackStorage & { rows: Map<string, { enabled: boolean; last: Date | null }> } {
  const rows = new Map<string, { enabled: boolean; last: Date | null }>();
  return {
    rows,
    initialize: () => Promise.resolve(),
    claim: (userId, now, since) => {
      const row = rows.get(userId);
      if (!row) {
        rows.set(userId, { enabled: true, last: now });
        return Promise.resolve(true);
      }
      if (!row.enabled || (row.last && row.last > since)) return Promise.resolve(false);
      row.last = now;
      return Promise.resolve(true);
    },
    enabled: (userId) => Promise.resolve(rows.get(userId)?.enabled ?? true),
    setEnabled: (userId, enabled) => {
      rows.set(userId, { enabled, last: rows.get(userId)?.last ?? null });
      return Promise.resolve();
    },
  };
}

function setup(channelId: string | undefined = CHANNEL, post: DmFallbackDeps["post"] = () => Promise.resolve("sent")) {
  let time = Date.parse("2027-04-10T12:00:00Z");
  const storage = memoryStorage();
  const deps = { post: vi.fn(post), language: vi.fn(() => Promise.resolve("en" as const)) };
  const log = { info: vi.fn(), warn: vi.fn() };
  const service = new DmFallbackService(storage, deps, channelId, log, () => time);
  return { service, storage, deps, log, advance: (ms: number) => { time += ms; } };
}

describe("isDmClosedError", () => {
  it("matches Discord's cannot-send error only", () => {
    expect(isDmClosedError(closed)).toBe(true);
    expect(isDmClosedError({ rawError: { code: 50007 } })).toBe(true);
    expect(isDmClosedError({ code: 10013 })).toBe(false);
    expect(isDmClosedError(new Error("socket hang up"))).toBe(false);
    expect(isDmClosedError(null)).toBe(false);
  });
});

describe("dmFallbackNotice", () => {
  it("mentions only the member, silently, and never carries the DM's content", () => {
    const notice = dmFallbackNotice(USER, "reminder", "en");
    expect(notice.content).toContain(`<@${USER}>`);
    expect(notice.content).toContain("I couldn't DM you a reminder");
    expect(notice.content).toContain("Privacy Settings");
    expect(notice.allowedMentions).toEqual({ parse: [], users: [USER] });
    expect(notice.flags).toBe(MessageFlags.SuppressNotifications);
    const button = (notice.components?.[0] as unknown as { components: { data: { custom_id: string } }[] }).components[0];
    expect(button?.data.custom_id).toBe(`dm-fallback:off:${USER}`);
  });

  it("is written in the member's language", () => {
    expect(dmFallbackNotice(USER, "upkeep", "de").content).toContain("Basisunterhalt");
  });
});

describe("button ids and settings", () => {
  it("parses the notice and switch buttons", () => {
    expect(parseDmFallbackOffId(`dm-fallback:off:${USER}`)).toBe(USER);
    expect(parseDmFallbackOffId("dm-fallback:off:abc")).toBeNull();
    expect(parseDmFallbackSetId("dm-fallback:set:on")).toBe(true);
    expect(parseDmFallbackSetId("dm-fallback:set:off")).toBe(false);
    expect(parseDmFallbackSetId("dm-fallback:set:maybe")).toBeNull();
  });

  it("reads DM_FALLBACK_CHANNEL_ID and rejects a value that is not a channel id", () => {
    expect(loadDmFallbackChannel({})).toBeUndefined();
    expect(loadDmFallbackChannel({ DM_FALLBACK_CHANNEL_ID: ` ${CHANNEL} ` })).toBe(CHANNEL);
    expect(() => loadDmFallbackChannel({ DM_FALLBACK_CHANNEL_ID: "#general" })).toThrow(/channel ID/);
  });
});

describe("DmFallbackService", () => {
  it("posts one notice per member per hour", async () => {
    const { service, deps, advance } = setup();
    expect(await service.afterDmFailure(USER, "reminder", closed)).toBe(true);
    expect(await service.afterDmFailure(USER, "upkeep", closed)).toBe(false);
    expect(await service.afterDmFailure(OTHER, "upkeep", closed)).toBe(true);
    advance(NOTICE_WINDOW_MS - 1);
    expect(await service.afterDmFailure(USER, "ticket", closed)).toBe(false);
    advance(1);
    expect(await service.afterDmFailure(USER, "ticket", closed)).toBe(true);
    expect(deps.post).toHaveBeenCalledTimes(3);
    expect(deps.post.mock.calls[0]?.[0]).toBe(CHANNEL);
    expect(deps.post.mock.calls[0]?.[1]).toBe(USER);
  });

  it("does nothing for other errors, without a channel, or for a member who turned notices off", async () => {
    const off = setup("");
    expect(await off.service.afterDmFailure(USER, "reminder", closed)).toBe(false);
    expect(off.service.configured).toBe(false);

    const { service, deps } = setup();
    expect(await service.afterDmFailure(USER, "reminder", new Error("Discord is down"))).toBe(false);
    await service.setEnabled(USER, false);
    expect(await service.afterDmFailure(USER, "reminder", closed)).toBe(false);
    expect(await service.enabled(USER)).toBe(false);
    expect(deps.post).not.toHaveBeenCalled();
  });

  it("never throws and keeps the hourly claim when the channel can't take the post", async () => {
    const unavailable = setup(CHANNEL, () => Promise.resolve("unavailable"));
    expect(await unavailable.service.afterDmFailure(USER, "reminder", closed)).toBe(false);
    expect(unavailable.log.warn).toHaveBeenCalledWith(expect.stringContaining("DM_FALLBACK_CHANNEL_ID"));
    expect(await unavailable.service.afterDmFailure(USER, "reminder", closed)).toBe(false);
    expect(unavailable.deps.post).toHaveBeenCalledTimes(1);

    const failing = setup(CHANNEL, () => Promise.reject(new Error("Missing Access")));
    await expect(failing.service.afterDmFailure(USER, "reminder", closed)).resolves.toBe(false);
    expect(failing.log.warn).toHaveBeenCalled();
  });
});

describe("pressDmFallbackButton", () => {
  function press(customId: string, userId: string, service: unknown) {
    const reply = vi.fn<(payload: { content: string }) => Promise<void>>(() => Promise.resolve());
    const interaction = { customId, user: { id: userId }, client: { dmFallback: service }, reply };
    return { interaction: interaction as never, reply };
  }
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;

  it("lets only the mentioned member stop their notices", async () => {
    const { service } = setup();
    const stranger = press(`dm-fallback:off:${USER}`, OTHER, service);
    await pressDmFallbackButton(stranger.interaction, logger);
    expect(stranger.reply.mock.calls[0]?.[0].content).toBe(DM_FALLBACK_ANSWERS.notYours);
    expect(await service.enabled(USER)).toBe(true);

    const owner = press(`dm-fallback:off:${USER}`, USER, service);
    await pressDmFallbackButton(owner.interaction, logger);
    expect(owner.reply.mock.calls[0]?.[0].content).toBe(DM_FALLBACK_ANSWERS.off);
    expect(await service.enabled(USER)).toBe(false);
  });

  it("turns the presser's own notices back on, and says so when saving fails", async () => {
    const { service, storage } = setup();
    await service.setEnabled(USER, false);
    const on = press("dm-fallback:set:on", USER, service);
    await pressDmFallbackButton(on.interaction, logger);
    expect(on.reply.mock.calls[0]?.[0].content).toBe(DM_FALLBACK_ANSWERS.on);
    expect(await service.enabled(USER)).toBe(true);

    storage.setEnabled = () => Promise.reject(new Error("database down"));
    const failed = press("dm-fallback:set:off", USER, service);
    await pressDmFallbackButton(failed.interaction, logger);
    expect(failed.reply.mock.calls[0]?.[0].content).toBe(DM_FALLBACK_ANSWERS.unavailable);

    const missing = press("dm-fallback:set:off", USER, undefined);
    await pressDmFallbackButton(missing.interaction, logger);
    expect(missing.reply.mock.calls[0]?.[0].content).toBe(DM_FALLBACK_ANSWERS.unavailable);
  });
});

describe("known component ids", () => {
  it("routes both channel notice buttons", async () => {
    const { isKnownComponentInteraction } = await import("../../../../src/support/interactions/componentCustomIds.js");
    for (const customId of [`dm-fallback:off:${USER}`, "dm-fallback:set:on"]) {
      expect(isKnownComponentInteraction({ isButton: () => true, isAnySelectMenu: () => false, isModalSubmit: () => false, customId } as never)).toBe(true);
    }
  });
});
