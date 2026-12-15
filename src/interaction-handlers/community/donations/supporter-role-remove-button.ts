import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { ButtonInteraction, MessageFlags } from "discord.js";

import { REMOVE_SUPPORTER_ROLE_ID } from "../../../modules/community/donations/supporterRole.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

/** The button in a new supporter's DM: takes the Ko-fi supporter role off for good. Works for the presser only. */
class SupporterRoleRemoveButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, REMOVE_SUPPORTER_ROLE_ID) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const service = interaction.client.supporterRole;
    const result = service ? await service.remove(interaction.user.id) : "unavailable";
    const content = result === "removed"
      ? "Done. The supporter role is off and the bot won't give it to you again. Thank you for your support!"
      : result === "not-held"
        ? "You don't have the supporter role, and the bot won't give it to you again."
        : "The supporter role can't be changed right now. Ask a staff member to take it off.";
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  }
}

export { SupporterRoleRemoveButton };
