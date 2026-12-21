import { describe, expect, it, vi } from "vitest";
import { DiscordAPIError, type Client, type Message } from "discord.js";
import { ChatChannelCleanup, isOldRelayLine, OLD_RELAY_CLEANUP } from "../../../src/modules/chat/ChatChannelCleanup.js";

const botId = "345678901234567890";
const DAY = 24 * 60 * 60_000;
const NOW = 100 * DAY;

function message(id: string, content: string, options: { author?: string; webhookId?: string | null; ageDays?: number } = {}) {
  return { id, content, author: { id: options.author ?? botId }, webhookId: options.webhookId ?? null, createdTimestamp: NOW - (options.ageDays ?? 1) * DAY, delete: vi.fn().mockResolvedValue(undefined) } as unknown as Message & { delete: ReturnType<typeof vi.fn> };
}

function setup(history: Message[], options: { done?: boolean; bulkFails?: boolean } = {}) {
  const fetch = vi.fn(({ before }: { limit: number; before?: string }) => {
    const start = before ? history.findIndex((entry) => entry.id === before) + 1 : 0;
    return Promise.resolve(new Map(history.slice(start, start + 100).map((entry) => [entry.id, entry])));
  });
  const bulkDelete = options.bulkFails ? vi.fn().mockRejectedValue(new Error("Missing Permissions")) : vi.fn().mockResolvedValue(undefined);
  const deleteById = vi.fn().mockResolvedValue(undefined);
  const channel = { id: "c1", messages: { fetch, delete: deleteById }, bulkDelete };
  const client = { user: { id: botId }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
  const storage = { initialize: vi.fn(), isDone: vi.fn().mockResolvedValue(Boolean(options.done)), markDone: vi.fn().mockResolvedValue(undefined) };
  const log = { info: vi.fn(), warn: vi.fn() };
  return { cleanup: new ChatChannelCleanup(client, storage, log, () => NOW), bulkDelete, deleteById, storage, log, fetch };
}

describe("game chat cleanup", () => {
  it("recognises only the bot's own old-style relay lines", () => {
    expect(isOldRelayLine(message("1", "**[Hagga Basin] Keane:** g2g"), botId)).toBe(true);
    expect(isOldRelayLine(message("2", "**[Hagga Basin · Proximity] Desert \\*Walker\\*:** psst"), botId)).toBe(true);
    expect(isOldRelayLine(message("3", "**[Hagga Basin] Keane:** hi", { author: "999" }), botId)).toBe(false);
    expect(isOldRelayLine(message("4", "**[Hagga Basin] Keane:** hi", { webhookId: "1" }), botId)).toBe(false);
    expect(isOldRelayLine(message("5", "**Keane** `Hagga Basin` hi"), botId)).toBe(false);
    expect(isOldRelayLine(message("6", "I couldn't confirm delivery to the game"), botId)).toBe(false);
  });

  it("bulk-deletes recent old lines, deletes older ones one by one, keeps everything else and runs once", async () => {
    const recent = Array.from({ length: 150 }, (_, index) => message(`r${index}`, `**[Hagga Basin] Keane:** line ${index}`));
    const old = message("o1", "**[Hagga Basin] RealXKenny:** See ya", { ageDays: 30 });
    const keep = [message("k1", "hello from Discord", { author: "999" }), message("k2", "**Keane** `Hagga Basin` new look"), message("k3", "**[Hagga Basin] X:** via webhook", { webhookId: "7" })];
    const { cleanup, bulkDelete, storage, log } = setup([...recent.slice(0, 80), ...keep, ...recent.slice(80), old]);
    await cleanup.start(["c1", "c1"]);
    expect(bulkDelete).toHaveBeenCalledTimes(2);
    expect(bulkDelete.mock.calls.flatMap((call) => call[0] as string[])).toEqual(recent.map((entry) => entry.id));
    expect(old.delete).toHaveBeenCalledOnce();
    for (const entry of keep) expect(entry.delete).not.toHaveBeenCalled();
    expect(storage.markDone).toHaveBeenCalledExactlyOnceWith("c1", OLD_RELAY_CLEANUP, 151);
    expect(log.info.mock.calls.at(-1)?.[0]).toContain("removed 151");
  });

  it("skips a channel it already cleaned", async () => {
    const line = message("r1", "**[Hagga Basin] Keane:** hi");
    const { cleanup, fetch, storage } = setup([line], { done: true });
    await cleanup.start(["c1"]);
    expect(fetch).not.toHaveBeenCalled();
    expect(storage.markDone).not.toHaveBeenCalled();
  });

  it("falls back to single deletes without Manage Messages and ignores lines already gone", async () => {
    const lines = [message("r1", "**[Hagga Basin] Keane:** a"), message("r2", "**[Hagga Basin] Keane:** b")];
    const { cleanup, deleteById, storage } = setup(lines, { bulkFails: true });
    deleteById.mockRejectedValueOnce(new DiscordAPIError({ code: 10008, message: "Unknown Message" }, 10008, 404, "DELETE", "/x", {}));
    await cleanup.start(["c1"]);
    expect(deleteById).toHaveBeenCalledTimes(2);
    expect(storage.markDone).toHaveBeenCalledWith("c1", OLD_RELAY_CLEANUP, 1);
  });

  it("leaves the channel unmarked when deleting fails, so the next start tries again", async () => {
    const line = message("o1", "**[Hagga Basin] Keane:** a", { ageDays: 30 });
    line.delete.mockRejectedValue(new DiscordAPIError({ code: 50013, message: "Missing Permissions" }, 50013, 403, "DELETE", "/x", {}));
    const { cleanup, storage, log } = setup([line]);
    await cleanup.start(["c1"]);
    expect(storage.markDone).not.toHaveBeenCalled();
    expect(log.warn.mock.calls[0]?.[0]).toContain("tries again on the next start");
  });
});
