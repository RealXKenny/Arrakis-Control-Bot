import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, StringSelectMenuInteraction } from "discord.js";

import { ROLE_MENU_ID, ROLE_MENU_PREFIX } from "../../../modules/community/roles/rolePanel.js";
import { applyRoleChange, catalogRoleIds, currentCatalog, planRoleChange, summarizeChange } from "../../../modules/community/roles/roleSelection.js";
import { selectedRoleIds } from "../../../modules/community/roles/selfAssignableRoles.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

const handler = {
  async execute(interaction: StringSelectMenuInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!interaction.guild) {
      await interaction.editReply("Self-assignable roles can only be used inside a server.");
      return;
    }

    // The allowed roles are read again now, so a menu posted before a role was removed cannot grant it.
    const catalog = await currentCatalog(interaction.client, interaction.guild);
    const groupKey = interaction.customId.startsWith(ROLE_MENU_PREFIX) ? interaction.customId.slice(ROLE_MENU_PREFIX.length) : null;
    const group = groupKey === null ? null : catalog.groups.find((candidate) => candidate.key === groupKey);
    if (groupKey !== null && !group) {
      await interaction.editReply({ content: "That group isn't on the role panel anymore. Use the panel's current menus.", allowedMentions: { parse: [] } });
      return;
    }
    const allowed = group ? new Set(group.roles.map((role) => role.roleId)) : catalogRoleIds(catalog.groups);

    const member = await interaction.guild.members.fetch(interaction.user.id);
    const change = planRoleChange(new Set(member.roles.cache.keys()), allowed, selectedRoleIds(interaction.values, allowed));
    await applyRoleChange(member, change);
    await interaction.editReply({ content: summarizeChange(change), allowedMentions: { parse: [] } });
  },
};

class SelfAssignableRolesMenu extends RateLimitedInteractionHandler<StringSelectMenuInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.SelectMenu });
  }

  public override parse(interaction: StringSelectMenuInteraction) {
    return matchesCustomId(interaction.customId, ROLE_MENU_ID, ROLE_MENU_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: StringSelectMenuInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { SelfAssignableRolesMenu };
