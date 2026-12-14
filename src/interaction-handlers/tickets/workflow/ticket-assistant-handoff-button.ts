import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { ChannelType, MessageFlags, type ButtonInteraction } from "discord.js";

import { HANDOFF_BUTTON_PREFIX, parseHandoffTicketId } from "../../../modules/tickets/assistant/TicketAssistantService.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

/** "Talk to staff" under a ticket helper answer: hands the ticket to staff and the helper stops answering. */
const handler = {
  customId: "ticket-assistant:handoff",
  customIdPrefix: HANDOFF_BUTTON_PREFIX,

  async execute(interaction: ButtonInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ticketId = parseHandoffTicketId(interaction.customId);
    const assistant = container.client.ticketAssistant;
    if (!ticketId || !assistant || !interaction.guild || interaction.channel?.type !== ChannelType.GuildText) {
      await interaction.editReply("Staff already have this ticket.");
      return;
    }
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    const result = await assistant.requestStaff(ticketId, interaction.user.id, hasStaffRole(member), interaction.channel);
    await interaction.editReply(
      result === "handed-off" ? "Done. Staff have been asked to take over this ticket."
        : result === "not-allowed" ? "Only the member who opened this ticket or staff can use this button."
          : "Staff already have this ticket.",
    );
  },
};

class TicketAssistantHandoffButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, handler.customId, handler.customIdPrefix) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { TicketAssistantHandoffButton };
