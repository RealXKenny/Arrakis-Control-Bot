import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { ButtonInteraction, MessageFlags } from "discord.js";

import { CLEAR_ROLES_BUTTON_ID } from "../../../modules/community/roles/rolePanel.js";
import { applyRoleChange, catalogRoleIds, currentCatalog, planRoleChange } from "../../../modules/community/roles/roleSelection.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

class SelfRolesClearButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, CLEAR_ROLES_BUTTON_ID) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.guild) {
      await interaction.editReply("Self-assignable roles can only be used inside a server.");
      return;
    }
    const [catalog, member] = await Promise.all([currentCatalog(interaction.client, interaction.guild), interaction.guild.members.fetch(interaction.user.id)]);
    const change = planRoleChange(new Set(member.roles.cache.keys()), catalogRoleIds(catalog.groups), []);
    await applyRoleChange(member, change);
    const count = change.remove.length;
    await interaction.editReply({ content: count ? `Removed ${count} role${count === 1 ? "" : "s"} from the role panel.` : "You don't have any roles from the role panel.", allowedMentions: { parse: [] } });
  }
}

export { SelfRolesClearButton };
