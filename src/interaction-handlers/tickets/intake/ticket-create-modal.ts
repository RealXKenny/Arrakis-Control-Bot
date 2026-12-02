import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { MessageFlags, type ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger";
import { createTicket } from "../../../modules/tickets/ticketService";
import { getTicketCategory } from "../../../modules/tickets/ticketCategories";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds";

const handler = {
  customId: "ticket-create-modal",
  customIdPrefix: "ticket-create-modal:",

  async execute(interaction: ModalSubmitInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const category = getTicketCategory(interaction.customId.split(":", 2)[1]);
    const result = await createTicket(interaction, {
      subject: interaction.fields.getTextInputValue("ticket-subject").trim(),
      category: category.label,
      description: interaction.fields.getTextInputValue("ticket-description").trim(),
      stepsTried: interaction.fields.getTextInputValue("ticket-steps-tried").trim(),
      impact: interaction.fields.getTextInputValue("ticket-impact").trim(),
    });

    if (!result.created) {
      const destination = result.channel ? `<#${result.channel.id}>` : "still being created";
      await interaction.editReply(`You already have an active ticket ${destination}.`);
      return;
    }

    await interaction.editReply(`Ticket #${result.ticket.id} created: <#${result.channel?.id}>`);

    // The AI ticket helper (when on) answers the form right away; staff are pinged if it can't help.
    if (result.channel) {
      const channel = result.channel;
      void interaction.client.ticketAssistant?.onTicketCreated(result.ticket, channel)
        .catch((error: unknown) => scopedLogger(container.logger, "TICKETS").warn(`Ticket #${result.ticket.id}: the ticket helper couldn't start: ${error instanceof Error ? error.message : String(error)}`));
    }
  },
};

class TicketCreateModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return matchesCustomId(interaction.customId, handler.customId, handler.customIdPrefix) ? this.some() : this.none();
  }

  protected override handle(interaction: ModalSubmitInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { TicketCreateModal };
