import { AuditLogEvent } from "discord.js";
import { describe, expect, it } from "vitest";

import { isStormCountdownRename } from "../../../src/modules/audit/DiscordAuditLogForwarder";

const BOT = "111111111111111111";
const STORM = "222222222222222222";
const env = { STORM_COUNTDOWN_CHANNEL_ID: STORM } as NodeJS.ProcessEnv;

describe("isStormCountdownRename", () => {
  it("skips the bot's own updates to the storm countdown channel", () => {
    expect(isStormCountdownRename({ action: AuditLogEvent.ChannelUpdate, executorId: BOT, targetId: STORM }, BOT, env)).toBe(true);
  });

  it("keeps channel updates by other people, on other channels, or of other kinds", () => {
    expect(isStormCountdownRename({ action: AuditLogEvent.ChannelUpdate, executorId: "333333333333333333", targetId: STORM }, BOT, env)).toBe(false);
    expect(isStormCountdownRename({ action: AuditLogEvent.ChannelUpdate, executorId: BOT, targetId: "444444444444444444" }, BOT, env)).toBe(false);
    expect(isStormCountdownRename({ action: AuditLogEvent.ChannelDelete, executorId: BOT, targetId: STORM }, BOT, env)).toBe(false);
  });

  it("keeps everything when the countdown channel is off or invalid", () => {
    expect(isStormCountdownRename({ action: AuditLogEvent.ChannelUpdate, executorId: BOT, targetId: STORM }, BOT, {} as NodeJS.ProcessEnv)).toBe(false);
    expect(isStormCountdownRename({ action: AuditLogEvent.ChannelUpdate, executorId: BOT, targetId: STORM }, BOT, { STORM_COUNTDOWN_CHANNEL_ID: "nope" } as NodeJS.ProcessEnv)).toBe(false);
  });
});
