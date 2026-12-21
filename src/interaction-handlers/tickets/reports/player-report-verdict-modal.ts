import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { MessageFlags, type ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { formatVerdictLog, formatVerdictNotice, getOutcome, parseReportTicketId } from "../../../modules/tickets/reports/playerReports.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

const handler = {
  customIdPrefix: "player-report-verdict-modal:",

  /**
   * Records the verdict once: a short public line in the report ticket (no staff note), the full verdict in the
   * Discord audit channel, and the dashboard's audit log. It never sanctions anyone; staff use /moderation for that.
   */
  async execute(interaction: ModalSubmitInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const ticketId = parseReportTicketId(interaction.customId);
    const reports = container.client.playerReports;
    const outcome = getOutcome(interaction.fields.getStringSelectValues("report-outcome")[0]);
    if (!ticketId || !reports || !interaction.guild || !outcome) {
      await interaction.editReply("This report is no longer available.");
      return;
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (!hasStaffRole(member)) {
      await interaction.editReply("Only configured staff members can record a verdict.");
      return;
    }

    const current = await reports.get(ticketId);
    if (!current || current.guildId !== interaction.guild.id) {
      await interaction.editReply("This report is no longer available.");
      return;
    }

    const note = interaction.fields.getTextInputValue("report-note").trim() || null;
    const resolved = await reports.resolve(ticketId, { outcome: outcome.value, note, resolvedBy: member.id, resolvedByName: member.displayName });
    if (!resolved) {
      const latest = await reports.get(ticketId);
      await interaction.editReply({ content: latest?.resolvedBy ? `A verdict was already recorded by <@${latest.resolvedBy}>.` : "The verdict could not be recorded.", allowedMentions: { parse: [] } });
      return;
    }

    const channel = interaction.channel;
    if (channel?.isSendable()) {
      await channel.send({ content: formatVerdictNotice(resolved), allowedMentions: { parse: [] } }).catch((error: unknown) => {
        scopedLogger(container.logger, "TICKETS").warn(`Report #${ticketId}: the verdict notice could not be posted: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    await container.client.auditLogger.send("Player report reviewed", formatVerdictLog(resolved), [], "moderation").catch(() => undefined);

    await interaction.editReply(`Verdict recorded: **${outcome.label}**. ${outcome.value === "action-taken" || outcome.value === "warning" ? "Apply any Discord sanction with /moderation if you have not yet. " : ""}You can close the ticket when you are done.`);
  },
};

class PlayerReportVerdictModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return interaction.customId.startsWith(handler.customIdPrefix) ? this.some() : this.none();
  }

  protected override handle(interaction: ModalSubmitInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { PlayerReportVerdictModal };
