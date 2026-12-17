import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { ButtonInteraction, MessageFlags } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { replyLinkingNotSetUp, replyWithAdapterFailure } from "../../../support/interactions/adapterFailureReply.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";
import { recordUnlink } from "../../../modules/players/linking/linkSwitch.js";

const handler = {
  customId: "player-unlink",

  async execute(interaction: ButtonInteraction): Promise<void> {
    const { discordAdapter, auditLogger } = container.client;

    if (!discordAdapter) {
      await replyLinkingNotSetUp(interaction);
      return;
    }

    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const actorContext = createActorContext(interaction, "player-unlink");
    let result: Awaited<ReturnType<typeof discordAdapter.unlinkPlayer>>;

    try {
      result = await discordAdapter.unlinkPlayer(actorContext);
    } catch (error: unknown) {
      if (await replyWithAdapterFailure(interaction, error, "Player unlink")) return;
      throw error;
    }

    await interaction.editReply(truncateDiscordText(result?.message ?? "Your Dune character has been unlinked.", 1_900, "…"));

    if (result?.ok) {
      await container.client.playerLinkRecords
        ?.remove(interaction.user.id)
        .catch((error: unknown) => scopedLogger(container.logger, "PLAYERS").warn(`Could not forget the link time for ${interaction.user.tag}.`, error));
      const history = container.client.playerLinkHistory;
      if (history) await recordUnlink(history, interaction.user.id).catch((error: unknown) => scopedLogger(container.logger, "PLAYERS").warn(`Could not record the unlink for ${interaction.user.tag}.`, error));
      await auditLogger?.playerUnlinked(interaction);
    }
  },
};

class PlayerUnlinkButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, handler.customId) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { PlayerUnlinkButton, handler as playerUnlinkHandler };
