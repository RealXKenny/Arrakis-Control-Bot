import type { VoiceState } from "discord.js";

import type { DiscordAuditLogger } from "./DiscordAuditLogger.js";
import { safeLogText, userRef } from "./logStyle.js";

type VoiceSide = Pick<VoiceState, "channelId" | "channel" | "member">;

/** Writes joins, moves and leaves to the voice log. Mutes, deafens and bots are not logged. */
async function logVoiceChange(auditLogger: DiscordAuditLogger | undefined, oldState: VoiceSide, newState: VoiceSide): Promise<void> {
  const channelId = auditLogger?.channels.voice;
  const member = newState.member ?? oldState.member;
  if (!channelId || !member || member.user.bot || oldState.channelId === newState.channelId) return;
  // The name is written out too: temporary rooms are deleted once they empty, which breaks the mention.
  const room = (side: VoiceSide) => `<#${side.channelId}>${side.channel ? ` (${safeLogText(side.channel.name, 100)})` : ""}`;
  const who = userRef(member.user);
  const [title, line] = !oldState.channelId
    ? ["Voice joined", `${who} joined ${room(newState)}`]
    : !newState.channelId
      ? ["Voice left", `${who} left ${room(oldState)}`]
      : ["Voice moved", `${who} moved from ${room(oldState)} to ${room(newState)}`];
  await auditLogger.sendTo(channelId, title, [line], [], { footer: [`User ${member.id}`] });
}

export { logVoiceChange };
