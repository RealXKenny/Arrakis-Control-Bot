import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { MessageFlags, ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { readPlayerLinkingConfig } from "../../../infrastructure/config/playerLinking.js";
import type { DiscordAdapterVerifyResult } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { DISCORD_LIMITS, truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { replyLinkingNotSetUp, replyWithAdapterFailure } from "../../../support/interactions/adapterFailureReply.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";
import type { PlayerLinkEvent } from "../../../infrastructure/database/members/PlayerLinkHistoryRepository.js";
import { pendingSwitches, recordVerifiedLink } from "../../../modules/players/linking/linkSwitch.js";

type VerifiedPlayerLink = Extract<DiscordAdapterVerifyResult, { ok: true }>;

const handler = {
  customId: "player-verify-modal",

  async execute(interaction: ModalSubmitInteraction): Promise<void> {
    const { discordAdapter, auditLogger } = container.client;

    if (!discordAdapter) {
      await replyLinkingNotSetUp(interaction);
      return;
    }

    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const code = interaction.fields.getTextInputValue("verification-code").trim().toUpperCase();

    const actor = createActorContext(interaction, "player-verify");

    let result: DiscordAdapterVerifyResult;

    try {
      result = await discordAdapter.verifyPlayerLink(actor, code);
    } catch (error: unknown) {
      if (await replyWithAdapterFailure(interaction, error, "Player link verification")) return;
      throw error;
    }

    if (!result.ok) {
      await interaction.editReply(truncateDiscordText(result.message, 1_900, "…"));
      return;
    }

    await applyLinkedMemberProfile(interaction, result);

    // The link time staff see in /userinfo (#112). A failed write only loses that time, never the link.
    await container.client.playerLinkRecords
      ?.linked(interaction.user.id)
      .catch((error: unknown) => scopedLogger(container.logger, "PLAYERS").warn(`Could not record the link time for ${interaction.user.tag}.`, error));

    // Link history for staff (#65). A switch started with Switch Character names the old character; otherwise the
    // history's last linked character does. A failed write only loses the history line, never the link.
    const pending = pendingSwitches.take(interaction.user.id);
    const history = container.client.playerLinkHistory;
    let previousName: string | null = null;
    let event: PlayerLinkEvent = "linked";
    if (history) {
      try {
        const recorded = await recordVerifiedLink(history, interaction.user.id, result.characterName, pending);
        event = recorded.event;
        previousName = recorded.previousName;
      } catch (error: unknown) {
        scopedLogger(container.logger, "PLAYERS").warn(`Could not record the link history for ${interaction.user.tag}.`, error);
      }
    }

    await interaction.editReply(truncateDiscordText(result.message ?? (event === "switched" ? "Your link has moved to your new Dune character." : "Your Dune character has been linked."), 1_900, "…"));

    const linked = { characterName: result.characterName, controllerId: result.controllerId === null ? null : String(result.controllerId) };
    await (event === "switched" ? auditLogger?.playerSwitched(interaction, previousName, linked) : auditLogger?.playerLinked(interaction, linked));
  },
};

class PlayerVerifyModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return matchesCustomId(interaction.customId, handler.customId) ? this.some() : this.none();
  }

  protected override handle(interaction: ModalSubmitInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { PlayerVerifyModal, handler as playerVerifyHandler };

async function applyLinkedMemberProfile(interaction: ModalSubmitInteraction, result: VerifiedPlayerLink): Promise<void> {
  if (!interaction.guild) {
    return;
  }

  try {
    const { linkedRoleId } = readPlayerLinkingConfig();
    const member = await interaction.guild.members.fetch(interaction.user.id);

    if (linkedRoleId && !member.roles.cache.has(linkedRoleId)) {
      await member.roles.add(linkedRoleId, "Dune character account linked");
    }

    const characterName = result.characterName;

    // Dev note: a nickname longer than 32 characters is a sandworm in a stillsuit; Discord refuses to fit it.
    if (characterName && Array.from(characterName).length <= DISCORD_LIMITS.nickname && member.manageable && member.nickname !== characterName) {
      await member.setNickname(characterName, "Dune character account linked");
    }

    scopedLogger(container.logger, "PLAYERS").info(`Applied linked role and nickname for ${interaction.user.tag}.`);
  } catch (error: unknown) {
    scopedLogger(container.logger, "PLAYERS").warn(`Could not update Discord member profile for ${interaction.user.tag}; ` + "linking itself succeeded.", error);
  }
}
