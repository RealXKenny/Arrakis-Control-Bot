import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, type MessageMentionOptions } from "discord.js";

import type { RaidState } from "../../../infrastructure/database/moderation/RaidModeRepository.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { STATUS_HELD_SHOWN } from "./raidPolicy.js";

/** A Components V2 card that can be both sent and edited in place. */
interface RaidCard {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: MessageMentionOptions;
}

const unix = (date: Date): number => Math.floor(date.getTime() / 1_000);

/** The settings line shared by the status card and the command replies. */
function describeRaidSettings(state: Pick<RaidState, "slowmodeSeconds" | "invitesPaused" | "holdJoins">): string[] {
  return [
    `**Slowmode:** ${state.slowmodeSeconds} seconds in text channels that had less`,
    `**Invites:** ${state.invitesPaused ? "paused" : "not changed"}`,
    `**New members:** ${state.holdJoins ? "held for review" : "let in as usual"}`,
  ];
}

/**
 * The raid mode card in the review channel: what raid mode changed, who started it and the members it is holding.
 * It is edited (at most every 10 seconds) as members are held, and once more with the summary when raid mode ends.
 * Member mentions are shown but never ping (`allowedMentions: { parse: [] }`).
 */
function buildRaidStatus(state: RaidState): RaidCard {
  const held = state.held;
  const shown = held.slice(-STATUS_HELD_SHOWN).reverse();
  const heldLines = held.length
    ? [`**Held members (${held.length})**`, ...shown.map((member) => `- <@${member.userId}> · joined <t:${unix(member.heldAt)}:R>`), ...(held.length > shown.length ? [`-# …and ${held.length - shown.length} more.`] : [])]
    : ["No members are held yet."];
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.danger)
    .addTextDisplayComponents((text) => text.setContent("## Raid mode is on"))
    .addTextDisplayComponents((text) => text.setContent([`Started by <@${state.startedBy}> <t:${unix(state.startedAt)}:R>.`, ...describeRaidSettings(state)].join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(heldLines.join("\n"), 2_500)))
    .addTextDisplayComponents((text) => text.setContent("-# `/moderation raid admit` lets one member in. `/moderation raid off` puts everything back."));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The card after raid mode ended, with the summary lines staff also got in their reply. */
function buildRaidEnded(endedBy: string, summary: readonly string[]): RaidCard {
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.success)
    .addTextDisplayComponents((text) => text.setContent("## Raid mode ended"))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText([`Ended by <@${endedBy}>.`, ...summary].join("\n"), 3_000)));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export { buildRaidEnded, buildRaidStatus, describeRaidSettings, type RaidCard };
