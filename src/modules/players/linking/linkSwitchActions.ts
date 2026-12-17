import { container } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction, type ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { DiscordAdapterMutationResult } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createV2Response } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { replyLinkingNotSetUp, replyWithAdapterFailure } from "../../../support/interactions/adapterFailureReply.js";
import { LINK_RESPONSE_BANNER, linkVerificationCard, switchRefusedCard } from "./linkCards.js";
import { pendingSwitches, recordUnlink } from "./linkSwitch.js";

/**
 * The Discord side of switching a linked character (#65). The rules and the reasons behind them are in
 * `linkSwitch.ts`; these two functions run the `player-switch-modal` submit and the `player-switch-unlink` button.
 */

const escapeName = (name: string) => name.replace(/[\\*_`~|>#[\]()<@]/g, (character) => `\\${character}`);
const log = () => scopedLogger(container.logger, "PLAYERS");

/** Answers the deferred reply with the code card, noting which link stays in place until the code is entered. */
async function showCodeSent(interaction: ModalSubmitInteraction | ButtonInteraction, result: DiscordAdapterMutationResult, keptName: string | null): Promise<void> {
  const note = keptName ? `Your current link to **${escapeName(keptName)}** stays in place until you enter this code.` : undefined;
  await interaction.editReply({ content: null, ...createV2Response([linkVerificationCard(result.message, note)], [], LINK_RESPONSE_BANNER), allowedMentions: { parse: [] } });
}

/**
 * `player-switch-modal`: asks the Console to send a code to the new character while the old link stays. A failed
 * read of the current link only means the history may not name the old character; the switch still starts.
 */
async function submitSwitchCharacter(interaction: ModalSubmitInteraction): Promise<void> {
  const { discordAdapter, auditLogger } = container.client;
  if (!discordAdapter) {
    await replyLinkingNotSetUp(interaction);
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const newName = interaction.fields.getTextInputValue("character-name").trim();
  const actor = createActorContext(interaction, "player-switch");

  const current = await discordAdapter.getCurrentPlayer(actor).catch(() => null);
  const linkedName = current?.linked === true && typeof current.characterName === "string" && current.characterName.trim() ? current.characterName.trim() : null;

  if (linkedName && linkedName.toLowerCase() === newName.toLowerCase()) {
    await interaction.editReply({ content: `You are already linked to **${escapeName(linkedName)}**.`, allowedMentions: { parse: [] } });
    return;
  }

  pendingSwitches.start(interaction.user.id, linkedName, newName);

  let result: DiscordAdapterMutationResult;
  try {
    result = await discordAdapter.linkPlayer(actor, newName);
  } catch (error: unknown) {
    if (await replyWithAdapterFailure(interaction, error, "Character switch")) return;
    throw error;
  }

  if (!result?.ok) {
    log().info(`Console refused a switch code for ${interaction.user.tag}.`, { linked: Boolean(linkedName) });
    const reason = result?.error ?? result?.message ?? "Unable to start the character switch.";
    await interaction.editReply({ content: null, ...createV2Response([switchRefusedCard(reason, linkedName)], [], LINK_RESPONSE_BANNER), allowedMentions: { parse: [] } });
    return;
  }

  await auditLogger?.playerLinkRequested(interaction, { characterName: result.characterName ?? newName, expiresInSeconds: result.expiresInSeconds ?? null });
  await showCodeSent(interaction, result, linkedName);
}

/**
 * `player-switch-unlink`: for a Console that will not send a code while an account is linked. Unlinks, then asks for
 * the new character's code in the same press. It only acts on a switch this member started in the last 15 minutes,
 * and stops if the unlink is refused, so the old link is only removed when the code request is about to be sent.
 */
async function pressSwitchUnlink(interaction: ButtonInteraction): Promise<void> {
  const { discordAdapter, auditLogger, playerLinkRecords, playerLinkHistory } = container.client;
  if (!discordAdapter) {
    await replyLinkingNotSetUp(interaction);
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const pending = pendingSwitches.peek(interaction.user.id);
  if (!pending) {
    await interaction.editReply("This switch has expired. Press Switch Character again.");
    return;
  }

  const actor = createActorContext(interaction, "player-switch");
  let unlinked: DiscordAdapterMutationResult;
  try {
    unlinked = await discordAdapter.unlinkPlayer(actor);
  } catch (error: unknown) {
    if (await replyWithAdapterFailure(interaction, error, "Character switch unlink")) return;
    throw error;
  }
  if (!unlinked?.ok) {
    await interaction.editReply(truncateDiscordText(unlinked?.error ?? unlinked?.message ?? "Your character could not be unlinked. Nothing was changed.", 1_900, "…"));
    return;
  }

  await playerLinkRecords?.remove(interaction.user.id).catch((error: unknown) => log().warn(`Could not forget the link time for ${interaction.user.tag}.`, error));
  if (playerLinkHistory) await recordUnlink(playerLinkHistory, interaction.user.id, pending.oldName).catch((error: unknown) => log().warn(`Could not record the unlink for ${interaction.user.tag}.`, error));
  await auditLogger?.playerUnlinked(interaction);

  let result: DiscordAdapterMutationResult;
  try {
    result = await discordAdapter.linkPlayer(actor, pending.newName);
  } catch (error: unknown) {
    if (await replyWithAdapterFailure(interaction, error, "Character switch")) return;
    throw error;
  }
  if (!result?.ok) {
    const reason = truncateDiscordText(result?.error ?? result?.message ?? "No reason was given.", 1_200, "…");
    await interaction.editReply(`Your old character was unlinked, but the game console did not send a code to the new one: ${reason}\nPress Link Account to try again.`);
    return;
  }

  await auditLogger?.playerLinkRequested(interaction, { characterName: result.characterName ?? pending.newName, expiresInSeconds: result.expiresInSeconds ?? null });
  await showCodeSent(interaction, result, null);
}

export { pressSwitchUnlink, submitSwitchCharacter };
