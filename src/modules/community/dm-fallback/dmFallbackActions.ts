import { ActionRowBuilder, MessageFlags, type ButtonBuilder, type ButtonInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { DM_FALLBACK_ANSWERS, dmFallbackSwitch, parseDmFallbackOffId, parseDmFallbackSetId } from "./dmFallback.js";

type Logger = Parameters<typeof scopedLogger>[0];

/**
 * The channel-notice buttons (#116). "Stop these notices" under a public notice works only for the member it mentions;
 * the on/off switch (on `/notify` and under these answers) always changes the presser's own setting. Answers are
 * private and carry the switch, so a member can undo a press straight away. Text is English; the interaction
 * localization translates it into the presser's language.
 */
export async function pressDmFallbackButton(interaction: ButtonInteraction, logger: Logger): Promise<void> {
  const service = interaction.client.dmFallback;
  const owner = parseDmFallbackOffId(interaction.customId);
  const wanted = owner ? false : parseDmFallbackSetId(interaction.customId);
  const reply = (content: string, enabled?: boolean) => interaction.reply({
    content,
    components: enabled === undefined ? [] : [new ActionRowBuilder<ButtonBuilder>().addComponents(dmFallbackSwitch(enabled))],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
  if (!service || wanted === null) {
    await reply(DM_FALLBACK_ANSWERS.unavailable);
    return;
  }
  if (owner && owner !== interaction.user.id) {
    await reply(DM_FALLBACK_ANSWERS.notYours);
    return;
  }
  try {
    await service.setEnabled(interaction.user.id, wanted);
  } catch (error: unknown) {
    scopedLogger(logger, "DM-FALLBACK").warn("Unable to save a member's channel notice setting.", error);
    await reply(DM_FALLBACK_ANSWERS.unavailable);
    return;
  }
  await reply(wanted ? DM_FALLBACK_ANSWERS.on : DM_FALLBACK_ANSWERS.off, wanted);
}
