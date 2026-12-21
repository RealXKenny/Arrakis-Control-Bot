import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { MessageFlags, type ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { announceTicketToStaff, createTicket, ticketStaffRole } from "../../../modules/tickets/ticketService.js";
import { playerReportIntake } from "../../../modules/tickets/reports/playerReports.js";
import { PLAYER_REPORT_CATEGORY, getTicketCategory, ticketCategoryValueForLabel } from "../../../modules/tickets/ticketCategories.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

const handler = {
  customId: "ticket-create-modal",
  customIdPrefix: "ticket-create-modal:",

  async execute(interaction: ModalSubmitInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const category = getTicketCategory(interaction.customId.split(":", 3)[1]);
    const report = category.value === PLAYER_REPORT_CATEGORY
      ? playerReportIntake({
          player: interaction.fields.getTextInputValue("report-player"),
          details: interaction.fields.getTextInputValue("report-details"),
          when: interaction.fields.getTextInputValue("report-when"),
          evidence: interaction.fields.getTextInputValue("report-evidence"),
        }, interaction.customId, interaction.user.id)
      : null;
    const result = report
      ? await createTicket(interaction, report.intake, { reportedName: report.reportedName, reportedUserId: report.reportedUserId })
      : await createTicket(interaction, {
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

    await interaction.editReply(report ? `Report #${result.ticket.id} sent to staff: <#${result.channel?.id}>. Only you and staff can see it.` : `Ticket #${result.ticket.id} created: <#${result.channel?.id}>`);

    if (!result.channel) return;
    const channel = result.channel;
    const ticket = result.ticket;
    const log = scopedLogger(container.logger, "TICKETS");
    const client = interaction.client;

    // Answer timer (#77): staff's first reply or a claim stops it; the alert service flags it if nobody answers.
    void client.ticketWaits?.track(ticket, channel.id, ticketCategoryValueForLabel(ticket.category))
      .catch((error: unknown) => log.warn(`Ticket #${ticket.id}: unable to start the answer timer: ${error instanceof Error ? error.message : String(error)}`));

    // The AI ticket helper (when on) answers the form right away and pings the category's staff only if it can't help.
    // Otherwise the category's staff role (#77) is pinged now.
    const assistant = client.ticketAssistant;
    if (assistant?.willAnswer(ticket)) {
      void assistant.onTicketCreated(ticket, channel)
        .catch((error: unknown) => log.warn(`Ticket #${ticket.id}: the ticket helper couldn't start: ${error instanceof Error ? error.message : String(error)}`));
      return;
    }
    void announceTicketToStaff(channel, ticket, ticketStaffRole(client.ticketRouting, ticket.category))
      .catch((error: unknown) => log.warn(`Ticket #${ticket.id}: unable to ping the category's staff: ${error instanceof Error ? error.message : String(error)}`));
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
