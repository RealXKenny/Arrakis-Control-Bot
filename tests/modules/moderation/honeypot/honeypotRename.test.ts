import { afterEach, describe, expect, it, vi } from "vitest";
import { ChannelType, PermissionFlagsBits, type Client } from "discord.js";
import { honeypotChannelName, renameHoneypotChannel, renameSlot, startHoneypotRename, stopHoneypotRename, FIRST_WORDS, NAME_PREFIX, SECOND_WORDS } from "../../../../src/modules/moderation/honeypot/honeypotRename.js";
import type { HoneypotConfig } from "../../../../src/infrastructure/config/honeypot.js";

const config: HoneypotConfig = { guildId: "123456789012345678", channelId: "223456789012345678", logChannelId: "323456789012345678", action: "softban", timeoutMinutes: 1440, deleteMessageMinutes: 60, timeoutFirst: false, dmMember: true, forwardMessage: false, renameHours: 8 };
const HOUR = 60 * 60_000;
const NAME_PATTERN = /^🍯・[a-z]+(-[a-z]+)*$/;

function fixture(options: { name?: string; manageChannels?: boolean; type?: ChannelType; renameHours?: number } = {}) {
  const channel = {
    id: config.channelId, guildId: config.guildId, type: options.type ?? ChannelType.GuildText, name: options.name ?? "do-not-post", topic: "Staff topic",
    permissionsFor: vi.fn(() => ({ has: (flag: bigint) => flag !== PermissionFlagsBits.ManageChannels || (options.manageChannels ?? true) })),
    edit: vi.fn((data: { name: string }) => { channel.name = data.name; return Promise.resolve(channel); }),
  };
  const client = { token: "test-token", user: { id: "bot" }, honeypot: { config: { ...config, renameHours: options.renameHours ?? 8 } }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
  return { channel, client: client as unknown as Client, config: client.honeypot.config };
}

afterEach(() => { vi.useRealTimers(); });

describe("honeypot channel names", () => {
  it("is a 🍯・word-word name that Discord keeps as written", () => {
    for (let slot = 0; slot < 500; slot += 1) {
      const name = honeypotChannelName("secret", config.channelId, slot);
      expect(name.startsWith(NAME_PREFIX)).toBe(true);
      expect(name).toMatch(NAME_PATTERN);
      expect(name.length).toBeLessThanOrEqual(100);
      expect(name).not.toContain("honeypot");
    }
    for (const word of [...FIRST_WORDS, ...SECOND_WORDS]) expect(word).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });
  it("is stable for a slot, changes every slot and depends on the secret", () => {
    expect(honeypotChannelName("secret", config.channelId, 42)).toBe(honeypotChannelName("secret", config.channelId, 42));
    for (let slot = 1; slot < 2_000; slot += 1) expect(honeypotChannelName("secret", config.channelId, slot)).not.toBe(honeypotChannelName("secret", config.channelId, slot - 1));
    const names = new Set(Array.from({ length: 200 }, (_, slot) => honeypotChannelName("secret", config.channelId, slot)));
    expect(names.size).toBeGreaterThan(150);
    const other = Array.from({ length: 20 }, (_, slot) => honeypotChannelName("other", config.channelId, slot));
    expect(other).not.toEqual(Array.from({ length: 20 }, (_, slot) => honeypotChannelName("secret", config.channelId, slot)));
  });
  it("slots are aligned to UTC boundaries of the interval", () => {
    const midnight = Date.UTC(2026, 11, 17);
    expect(renameSlot(midnight + 7 * HOUR + 59 * 60_000, 8)).toBe(renameSlot(midnight, 8));
    expect(renameSlot(midnight + 8 * HOUR, 8)).toBe(renameSlot(midnight, 8) + 1);
    expect(renameSlot(midnight + 16 * HOUR, 8)).toBe(renameSlot(midnight, 8) + 2);
  });
});

describe("renaming the trap channel", () => {
  it("edits only the name, never the topic", async () => {
    const f = fixture();
    const name = await renameHoneypotChannel(f.client, f.config, Date.UTC(2026, 11, 17, 9));
    expect(name).toMatch(NAME_PATTERN);
    expect(f.channel.edit).toHaveBeenCalledTimes(1);
    const [data] = f.channel.edit.mock.calls[0]!;
    expect(Object.keys(data).sort()).toEqual(["name", "reason"]);
    expect(f.channel.topic).toBe("Staff topic");
  });
  it("does nothing when the channel already has this slot's name (restarts, reconnects, other shards)", async () => {
    const now = Date.UTC(2026, 11, 17, 9);
    const f = fixture({ name: honeypotChannelName("test-token", config.channelId, renameSlot(now, 8)) });
    await renameHoneypotChannel(f.client, f.config, now);
    expect(f.channel.edit).not.toHaveBeenCalled();
  });
  it("keeps the name and warns once without Manage Channels", async () => {
    const f = fixture({ manageChannels: false });
    expect(await renameHoneypotChannel(f.client, f.config)).toBeUndefined();
    expect(await renameHoneypotChannel(f.client, f.config)).toBeUndefined();
    expect(f.channel.edit).not.toHaveBeenCalled();
  });
  it("is off with 0 hours and refuses channels that are not text channels in the guild", async () => {
    const off = fixture({ renameHours: 0 });
    expect(await renameHoneypotChannel(off.client, off.config)).toBeUndefined();
    expect(off.client.channels.fetch).not.toHaveBeenCalled();
    const voice = fixture({ type: ChannelType.GuildVoice });
    await expect(renameHoneypotChannel(voice.client, voice.config)).rejects.toThrow("text channel");
  });
  it("renames on start and again at each 8-hour boundary, with one timer per client", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 17, 5));
    const f = fixture();
    await startHoneypotRename(f.client);
    await startHoneypotRename(f.client);
    expect(f.channel.edit).toHaveBeenCalledTimes(1);
    const first = f.channel.name;
    await vi.advanceTimersByTimeAsync(3 * HOUR - 2_000);
    expect(f.channel.edit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(f.channel.edit).toHaveBeenCalledTimes(2);
    expect(f.channel.name).not.toBe(first);
    await vi.advanceTimersByTimeAsync(8 * HOUR);
    expect(f.channel.edit).toHaveBeenCalledTimes(3);
    stopHoneypotRename(f.client);
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(f.channel.edit).toHaveBeenCalledTimes(3);
  });
  it("keeps rotating after a failed rename", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 17, 7, 59));
    const f = fixture();
    await startHoneypotRename(f.client);
    f.channel.edit.mockRejectedValueOnce(new Error("Missing Permissions"));
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(f.channel.edit).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8 * HOUR);
    expect(f.channel.edit).toHaveBeenCalledTimes(3);
    stopHoneypotRename(f.client);
  });
});
