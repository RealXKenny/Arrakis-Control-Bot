import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import type { NewReminder, Reminder, ReminderStorage } from "../../../../src/infrastructure/database/reminders/ReminderRepository.js";
import { MAX_PENDING_PER_MEMBER, ReminderLimitError, ReminderService, formatReminder } from "../../../../src/modules/community/reminders/ReminderService.js";
import { parseReminderDelay, parseReminderRequest } from "../../../../src/modules/community/reminders/reminderTime.js";

class MemoryStorage implements ReminderStorage {
  public rows: Reminder[] = [];
  private next = 1;
  public initialize(): Promise<void> { return Promise.resolve(); }
  public create(reminder: NewReminder): Promise<Reminder> {
    const row = { ...reminder, id: this.next++, createdAt: new Date(Date.parse("2026-11-28T12:00:00Z")) };
    this.rows.push(row);
    return Promise.resolve(row);
  }
  public countPending(guildId: string, userId: string): Promise<number> { return Promise.resolve(this.rows.filter((row) => row.guildId === guildId && row.userId === userId).length); }
  public listPending(guildId: string, userId: string, limit: number): Promise<Reminder[]> { return Promise.resolve(this.rows.filter((row) => row.guildId === guildId && row.userId === userId).slice(0, limit)); }
  public cancel(guildId: string, userId: string, id: number): Promise<boolean> {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !(row.guildId === guildId && row.userId === userId && row.id === id));
    return Promise.resolve(this.rows.length < before);
  }
  public cancelAll(guildId: string, userId: string): Promise<number> {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !(row.guildId === guildId && row.userId === userId));
    return Promise.resolve(before - this.rows.length);
  }
  public claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Reminder[]> {
    const due = this.rows.filter((row) => guildIds.includes(row.guildId) && row.dueAt <= now).slice(0, limit);
    this.rows = this.rows.filter((row) => !due.includes(row));
    return Promise.resolve(due);
  }
}

describe("reminder delays", () => {
  it("reads common ways of writing a delay", () => {
    expect(parseReminderDelay("10m")).toBe(600_000);
    expect(parseReminderDelay("2h30m")).toBe(9_000_000);
    expect(parseReminderDelay("1d 4h")).toBe(100_800_000);
    expect(parseReminderDelay("1 week")).toBe(604_800_000);
    expect(parseReminderDelay("1 hour and 15 minutes")).toBe(4_500_000);
    expect(parseReminderDelay("1.5h")).toBe(5_400_000);
    expect(parseReminderDelay("45")).toBe(2_700_000);
  });

  it("reads delays written in words", () => {
    expect(parseReminderDelay("an hour")).toBe(3_600_000);
    expect(parseReminderDelay("a day")).toBe(86_400_000);
    expect(parseReminderDelay("one week")).toBe(604_800_000);
    expect(parseReminderDelay("half an hour")).toBe(1_800_000);
    expect(parseReminderDelay("an hour and 15 minutes")).toBe(4_500_000);
    expect(parseReminderRequest("remind me in an hour to check the spice")).toEqual({ delayMs: 3_600_000, text: "check the spice" });
    expect(parseReminderDelay("a while")).toBeNull();
  });

  it("refuses text that isn't a delay, and delays outside 1 minute to 365 days", () => {
    for (const input of ["", "soon", "10 parsecs", "10m please", "30s", "400d", "0"]) expect(parseReminderDelay(input)).toBeNull();
    expect(parseReminderDelay("365d")).toBe(365 * 86_400_000);
  });
});

describe("reminder requests in chat", () => {
  it("reads the common ways of asking", () => {
    expect(parseReminderRequest("remind me in 10m to stretch")).toEqual({ delayMs: 600_000, text: "stretch" });
    expect(parseReminderRequest("<@123456789012345678> please remind me in 2 hours about the raid!")).toEqual({ delayMs: 7_200_000, text: "the raid" });
    expect(parseReminderRequest("Remind me to refuel the ornithopter in 1 hour and 30 minutes")).toEqual({ delayMs: 5_400_000, text: "refuel the ornithopter" });
  });

  it("ignores messages that aren't reminder requests", () => {
    for (const text of ["remind me later", "can you remind me what the storm is", "remind me in a bit to eat", "what does remind me do"]) expect(parseReminderRequest(text)).toBeNull();
  });
});

describe("reminder service", () => {
  const now = Date.parse("2026-11-28T13:00:00Z");

  function setup() {
    const storage = new MemoryStorage();
    const channelSend = vi.fn().mockResolvedValue(undefined);
    const dmSend = vi.fn().mockResolvedValue(undefined);
    const fetchChannel = vi.fn().mockResolvedValue({ isSendable: () => true, send: channelSend });
    const client = {
      isReady: () => true,
      guilds: { cache: new Map([["guild", {}]]) },
      channels: { fetch: fetchChannel },
      users: { fetch: vi.fn().mockResolvedValue({ send: dmSend }) },
    } as unknown as Client;
    const log = { error: vi.fn() };
    const service = new ReminderService(client, storage, log, () => now);
    return { storage, service, channelSend, dmSend, fetchChannel, log };
  }

  const base = { guildId: "guild", channelId: "channel", userId: "member", text: "Check the spice harvester", private: false };

  it("delivers due reminders once in their channel, pinging only the member", async () => {
    const { service, storage, channelSend } = setup();
    await service.create({ ...base, dueAt: new Date(now - 1_000) });
    await service.create({ ...base, dueAt: new Date(now + 60_000) });
    expect(await service.deliverDue()).toBe(1);
    expect(await service.deliverDue()).toBe(0);
    expect(channelSend).toHaveBeenCalledOnce();
    expect(channelSend.mock.calls[0][0]).toMatchObject({ allowedMentions: { parse: [], users: ["member"] } });
    expect(channelSend.mock.calls[0][0].content).toContain("Check the spice harvester");
    expect(storage.rows).toHaveLength(1);
  });

  it("sends private reminders, and reminders whose channel is gone, by direct message", async () => {
    const { service, channelSend, dmSend, fetchChannel } = setup();
    await service.create({ ...base, private: true, dueAt: new Date(now - 1_000) });
    fetchChannel.mockRejectedValueOnce(new Error("Unknown Channel"));
    await service.create({ ...base, dueAt: new Date(now - 1_000) });
    expect(await service.deliverDue()).toBe(2);
    expect(channelSend).not.toHaveBeenCalled();
    expect(dmSend).toHaveBeenCalledTimes(2);
  });

  it("only claims reminders for guilds on this shard", async () => {
    const { service, storage } = setup();
    await service.create({ ...base, guildId: "other", dueAt: new Date(now - 1_000) });
    expect(await service.deliverDue()).toBe(0);
    expect(storage.rows).toHaveLength(1);
  });

  it("caps waiting reminders per member and lets members cancel their own", async () => {
    const { service } = setup();
    for (let index = 0; index < MAX_PENDING_PER_MEMBER; index += 1) await service.create({ ...base, dueAt: new Date(now + 60_000) });
    await expect(service.create({ ...base, dueAt: new Date(now + 60_000) })).rejects.toBeInstanceOf(ReminderLimitError);
    expect(await service.cancel("guild", "someone-else", 1)).toBe(false);
    expect(await service.cancel("guild", "member", 1)).toBe(true);
    await expect(service.create({ ...base, dueAt: new Date(now + 60_000) })).resolves.toMatchObject({ text: base.text });
  });

  it("clears all of a member's reminders in a server and no one else's", async () => {
    const { service, storage } = setup();
    await service.create({ ...base, dueAt: new Date(now + 60_000) });
    await service.create({ ...base, dueAt: new Date(now + 120_000) });
    await service.create({ ...base, userId: "other", dueAt: new Date(now + 60_000) });
    expect(await service.cancelAll("guild", "member")).toBe(2);
    expect(storage.rows.map((row) => row.userId)).toEqual(["other"]);
  });

  it("puts snooze buttons on direct-message reminders too, carrying the server", async () => {
    const { service, dmSend } = setup();
    await service.create({ ...base, private: true, dueAt: new Date(now - 1_000) });
    await service.deliverDue();
    expect(JSON.stringify(dmSend.mock.calls[0][0].components)).toContain("reminder-snooze:10:member:guild");
  });

  it("says when a reminder arrives late because the bot was offline", () => {
    const reminder = { ...base, id: 1, createdAt: new Date(now - 3_600_000), dueAt: new Date(now - 10 * 60_000) };
    expect(formatReminder(reminder, now)).toContain("the bot was offline");
    expect(formatReminder({ ...reminder, dueAt: new Date(now) }, now)).not.toContain("offline");
  });

  it("logs and retries later when the database is unavailable", async () => {
    const { service, storage, log } = setup();
    vi.spyOn(storage, "claimDue").mockRejectedValueOnce(new Error("db down"));
    expect(await service.deliverDue()).toBe(0);
    expect(log.error).toHaveBeenCalledOnce();
  });
});
