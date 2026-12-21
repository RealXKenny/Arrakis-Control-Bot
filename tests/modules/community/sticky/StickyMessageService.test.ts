import type { MessageCreateOptions } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StickyMessageStorage, StoredStickyMessage } from "../../../../src/infrastructure/database/sticky/StickyMessageRepository.js";
import { StickyMessageService, type StickyChannelGateway, type StickyMessageInput } from "../../../../src/modules/community/sticky/StickyMessageService.js";
import { STICKY_MIN_GAP_MS, STICKY_QUIET_MS } from "../../../../src/modules/community/sticky/stickyMessage.js";

function storage(rows: StoredStickyMessage[] = []): StickyMessageStorage & { saved: Map<string, string | null> } {
  const saved = new Map<string, string | null>();
  return {
    saved,
    initialize: vi.fn(() => Promise.resolve()),
    list: vi.fn(() => Promise.resolve(rows.map((row) => ({ ...row })))),
    save: vi.fn(() => Promise.resolve()),
    setMessageId: vi.fn((channelId: string, messageId: string | null) => {
      saved.set(channelId, messageId);
      return Promise.resolve();
    }),
    delete: vi.fn(() => Promise.resolve(true)),
  };
}

function gateway(): StickyChannelGateway & { sent: string[]; deleted: string[]; last?: string } {
  let next = 100;
  const state: StickyChannelGateway & { sent: string[]; deleted: string[]; last?: string } = {
    sent: [],
    deleted: [],
    channels: () => [{ id: "50", name: "📜・rules" }],
    lastMessageId: () => state.last,
    send: vi.fn((_channelId: string, payload: MessageCreateOptions) => {
      state.sent.push(JSON.stringify(payload.components));
      const id = String(next++);
      state.last = id;
      return Promise.resolve(id);
    }),
    delete: vi.fn((_channelId: string, messageId: string) => {
      state.deleted.push(messageId);
      return Promise.resolve();
    }),
  };
  return state;
}

const member = (id: string, extra: Partial<StickyMessageInput> = {}): StickyMessageInput => ({ id, channelId: "5", guildId: "9", system: false, webhookId: null, author: { bot: false }, ...extra } as StickyMessageInput);
const sticky: StoredStickyMessage = { guildId: "9", channelId: "5", content: "Read {#rules}", minMessages: 2, messageId: "old" };

describe("sticky message service", () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  it("moves the sticky after enough member messages and a quiet moment, then deletes the old copy", async () => {
    const discord = gateway();
    const store = storage([sticky]);
    const service = new StickyMessageService(discord, store, { warn: vi.fn() });
    await service.initialize();
    service.handleMessage(member("1"));
    await vi.advanceTimersByTimeAsync(STICKY_QUIET_MS * 2);
    expect(discord.sent).toHaveLength(0);
    service.handleMessage(member("2"));
    await vi.advanceTimersByTimeAsync(STICKY_QUIET_MS - 1);
    expect(discord.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(discord.sent).toHaveLength(1);
    expect(discord.sent[0]).toContain("Read <#50>");
    expect(discord.deleted).toEqual(["old"]);
    expect(store.saved.get("5")).toBe("100");
    service.stop();
  });

  it("ignores bots, webhooks, system messages and channels without a sticky", async () => {
    const discord = gateway();
    const service = new StickyMessageService(discord, storage([{ ...sticky, minMessages: 1 }]), { warn: vi.fn() });
    await service.initialize();
    service.handleMessage(member("1", { author: { bot: true } } as Partial<StickyMessageInput>));
    service.handleMessage(member("2", { webhookId: "77" }));
    service.handleMessage(member("3", { system: true }));
    service.handleMessage(member("4", { channelId: "6" }));
    await vi.advanceTimersByTimeAsync(STICKY_MIN_GAP_MS * 3);
    expect(discord.sent).toHaveLength(0);
    service.stop();
  });

  it("posts at most once per minimum gap in a busy channel", async () => {
    const discord = gateway();
    const service = new StickyMessageService(discord, storage([{ ...sticky, minMessages: 1 }]), { warn: vi.fn() });
    await service.initialize();
    for (let index = 0; index < 40; index += 1) {
      service.handleMessage(member(`m${index}`));
      await vi.advanceTimersByTimeAsync(5_000);
    }
    // 200 seconds of chatter: the first post after the longest wait, then one per gap.
    expect(discord.sent.length).toBeGreaterThanOrEqual(1);
    expect(discord.sent.length).toBeLessThanOrEqual(Math.ceil(200_000 / STICKY_MIN_GAP_MS));
    service.stop();
  });

  it("skips a timed move when its copy is already the last message, but staff can force one", async () => {
    const discord = gateway();
    discord.last = "old";
    const service = new StickyMessageService(discord, storage([sticky]), { warn: vi.fn() });
    await service.initialize();
    expect(await service.repost("5")).toBe(false);
    expect(await service.repost("5", true)).toBe(true);
    expect(discord.deleted).toEqual(["old"]);
  });

  it("keeps the old copy and the count when Discord refuses the post", async () => {
    const discord = gateway();
    discord.send = vi.fn(() => Promise.reject(new Error("Missing Access")));
    const warn = vi.fn();
    const store = storage([sticky]);
    const service = new StickyMessageService(discord, store, { warn });
    await service.initialize();
    expect(await service.repost("5", true)).toBe(false);
    expect(discord.deleted).toEqual([]);
    expect(store.setMessageId).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    service.stop();
  });

  it("saves, posts and removes a sticky", async () => {
    const discord = gateway();
    const store = storage();
    const service = new StickyMessageService(discord, store, { warn: vi.fn() });
    await service.initialize();
    expect(await service.set({ guildId: "9", channelId: "5", content: "Hi", minMessages: 3 }, "7")).toBe(true);
    expect(store.save).toHaveBeenCalledWith({ guildId: "9", channelId: "5", content: "Hi", minMessages: 3 }, "7");
    expect(service.list("9")).toEqual([{ guildId: "9", channelId: "5", content: "Hi", minMessages: 3, messageId: "100" }]);
    expect(await service.remove("5")).toBe(true);
    expect(discord.deleted).toEqual(["100"]);
    expect(service.list("9")).toEqual([]);
  });

  it("removes a note and its last copy once its end date passes, and never posts it after that", async () => {
    const discord = gateway();
    const store = storage([{ ...sticky, minMessages: 1, endsAt: 1_000_000 + 90_000 }, { ...sticky, channelId: "6", messageId: "keep", endsAt: null }]);
    const service = new StickyMessageService(discord, store, { warn: vi.fn() });
    await service.initialize();
    expect(service.get("5")).toBeDefined();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(discord.deleted).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.get("5")).toBeUndefined();
    expect(store.delete).toHaveBeenCalledWith("5");
    expect(discord.deleted).toEqual(["old"]);
    expect(service.get("6")).toBeDefined();
    service.handleMessage(member("7"));
    await vi.advanceTimersByTimeAsync(STICKY_QUIET_MS * 3);
    expect(discord.sent).toHaveLength(0);
    service.stop();
  });

  it("removes a note that ended while the bot was off as soon as it starts", async () => {
    const discord = gateway();
    const store = storage([{ ...sticky, endsAt: 999_000 }]);
    const service = new StickyMessageService(discord, store, { warn: vi.fn() });
    await service.initialize();
    expect(service.get("5")).toBeUndefined();
    expect(discord.deleted).toEqual(["old"]);
    expect(await service.repost("5", true)).toBe(false);
    service.stop();
  });

  it("does not post a note whose end date has already passed", async () => {
    const discord = gateway();
    const service = new StickyMessageService(discord, storage(), { warn: vi.fn() });
    await service.initialize();
    expect(await service.set({ guildId: "9", channelId: "5", content: "Old news", minMessages: 2, endsAt: 1 }, "1")).toBe(false);
    expect(discord.sent).toHaveLength(0);
    service.stop();
  });
});
