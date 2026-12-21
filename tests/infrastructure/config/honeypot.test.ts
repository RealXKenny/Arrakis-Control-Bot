import { describe, expect, it } from "vitest";
import { loadHoneypotConfig } from "../../../src/infrastructure/config/honeypot.js";

const env = { GUILD_ID: "123456789012345678", HONEYPOT_CHANNEL_ID: "223456789012345678", HONEYPOT_LOG_CHANNEL_ID: "323456789012345678" };

describe("honeypot configuration", () => {
  it("stays disabled without channel configuration", () => {
    expect(loadHoneypotConfig({})).toBeUndefined();
    expect(loadHoneypotConfig({ HONEYPOT_CHANNEL_ID: " " })).toBeUndefined();
  });
  it("defaults to softban with DMs and a one-hour delete window, and supports ban, timeout and log", () => {
    expect(loadHoneypotConfig(env)).toEqual({ ...{ guildId: env.GUILD_ID, channelId: env.HONEYPOT_CHANNEL_ID, logChannelId: env.HONEYPOT_LOG_CHANNEL_ID }, action: "softban", timeoutMinutes: 1440, deleteMessageMinutes: 60, timeoutFirst: false, dmMember: true, reinviteUrl: undefined, forwardMessage: false, renameHours: 8 });
    expect(loadHoneypotConfig({ ...env, HONEYPOT_ACTION: "kick" })?.action).toBe("softban");
    expect(loadHoneypotConfig({ ...env, HONEYPOT_ACTION: "ban" })?.action).toBe("ban");
    expect(loadHoneypotConfig({ ...env, HONEYPOT_ACTION: " TIMEOUT ", HONEYPOT_TIMEOUT_MINUTES: "40320" })).toMatchObject({ action: "timeout", timeoutMinutes: 40320 });
    expect(loadHoneypotConfig({ ...env, HONEYPOT_ACTION: "log" })?.action).toBe("log");
  });
  it("requires valid guild and both distinct channel IDs", () => {
    for (const key of Object.keys(env)) expect(() => loadHoneypotConfig({ ...env, [key]: "invalid" })).toThrow("valid Discord ID");
    expect(() => loadHoneypotConfig({ HONEYPOT_CHANNEL_ID: env.HONEYPOT_CHANNEL_ID })).toThrow();
    expect(() => loadHoneypotConfig({ HONEYPOT_LOG_CHANNEL_ID: env.HONEYPOT_LOG_CHANNEL_ID })).toThrow();
    expect(() => loadHoneypotConfig({ ...env, HONEYPOT_LOG_CHANNEL_ID: env.HONEYPOT_CHANNEL_ID })).toThrow("different");
  });
  it("rejects unknown actions and invalid timeout durations", () => {
    expect(() => loadHoneypotConfig({ ...env, HONEYPOT_ACTION: "mute" })).toThrow("HONEYPOT_ACTION");
    for (const value of ["0", "40321", "1.5", "NaN"]) expect(() => loadHoneypotConfig({ ...env, HONEYPOT_TIMEOUT_MINUTES: value })).toThrow("HONEYPOT_TIMEOUT_MINUTES");
  });
  it("reads the optional extras and rejects bad values", () => {
    expect(loadHoneypotConfig({ ...env, HONEYPOT_DELETE_MINUTES: "0", HONEYPOT_TIMEOUT_FIRST: "true", HONEYPOT_DM: "off", HONEYPOT_FORWARD_MESSAGE: "yes", HONEYPOT_REINVITE_URL: "https://discord.gg/abc123" }))
      .toMatchObject({ deleteMessageMinutes: 0, timeoutFirst: true, dmMember: false, forwardMessage: true, reinviteUrl: "https://discord.gg/abc123" });
    for (const value of ["-1", "10081", "2.5"]) expect(() => loadHoneypotConfig({ ...env, HONEYPOT_DELETE_MINUTES: value })).toThrow("HONEYPOT_DELETE_MINUTES");
    expect(() => loadHoneypotConfig({ ...env, HONEYPOT_DM: "maybe" })).toThrow("HONEYPOT_DM");
    expect(() => loadHoneypotConfig({ ...env, HONEYPOT_REINVITE_URL: "https://example.com/join" })).toThrow("HONEYPOT_REINVITE_URL");
  });
  it("renames the trap every 8 hours by default, takes 0 to 168, and rejects anything else", () => {
    expect(loadHoneypotConfig({ ...env, HONEYPOT_RENAME_HOURS: "0" })?.renameHours).toBe(0);
    expect(loadHoneypotConfig({ ...env, HONEYPOT_RENAME_HOURS: " 24 " })?.renameHours).toBe(24);
    expect(loadHoneypotConfig({ ...env, HONEYPOT_RENAME_HOURS: "168" })?.renameHours).toBe(168);
    for (const value of ["-1", "169", "1.5", "often"]) expect(() => loadHoneypotConfig({ ...env, HONEYPOT_RENAME_HOURS: value })).toThrow("HONEYPOT_RENAME_HOURS");
  });
});
