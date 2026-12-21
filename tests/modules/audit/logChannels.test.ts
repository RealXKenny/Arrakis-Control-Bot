import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { loadLogChannels } from "../../../src/modules/audit/logChannels.js";
import { DiscordAuditLogger } from "../../../src/modules/audit/DiscordAuditLogger.js";
import { logVoiceChange } from "../../../src/modules/audit/voiceLog.js";

function setUp(channels = {}) {
  const send = vi.fn().mockResolvedValue(undefined);
  const fetch = vi.fn().mockResolvedValue({ isSendable: () => true, send });
  const logger = new DiscordAuditLogger({ channels: { fetch } } as unknown as Client, "audit", "activity", channels);
  return { logger, fetch, send };
}

describe("log channels", () => {
  it("reads only the channels that are set", () => {
    expect(loadLogChannels({ MOD_LOG_CHANNEL_ID: " 1 ", VOICE_LOG_CHANNEL_ID: "" })).toEqual({ moderation: "1" });
  });

  it("uses a category's own channel and otherwise the channel it used before", async () => {
    const own = setUp({ system: "system", memberJoin: "joins" });
    await own.logger.send("System backup restored", ["x"], [], "system");
    await own.logger.activity("memberJoin", "Member joined", ["x"]);
    await own.logger.send("Player unlinked", ["x"]);
    await own.logger.activity("message", "Message deleted", ["x"]);
    expect(own.fetch.mock.calls.map(([id]) => id)).toEqual(["system", "joins", "audit", "activity"]);
  });

  it("logs voice joins, moves and leaves only with a voice log channel", async () => {
    const member = { id: "7", user: { id: "7", tag: "paul", bot: false } };
    const outside = { channelId: null, channel: null, member };
    const inside = { channelId: "9", channel: { name: "Sietch" }, member };
    const off = setUp();
    await logVoiceChange(off.logger, outside as never, inside as never);
    expect(off.send).not.toHaveBeenCalled();
    const on = setUp({ voice: "voice" });
    await logVoiceChange(on.logger, outside as never, inside as never);
    await logVoiceChange(on.logger, inside as never, inside as never);
    await logVoiceChange(on.logger, inside as never, outside as never);
    expect(on.send).toHaveBeenCalledTimes(2);
  });
});
