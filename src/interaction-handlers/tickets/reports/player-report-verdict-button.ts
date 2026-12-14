import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction, type GuildMember } from "discord.js";

import { buildVerdictModal, parseReportTicketId } from "../../../modules/tickets/reports/playerReports.js";
import { PRE_ACKNOWLEDGEMENT_DEADLINE_MS, withDeadline } from "../../../shared/async/withDeadline.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

const handler = {
  customIdPrefix: "player-report:verdict:",

  /** Opens the verdict form for staff. The modal submit checks staff roles and the report again. */
  async execute(interaction: ButtonInteraction): Promise<void> {
    const ticketId = parseReportTicketId(interaction.customId);
    const reports = container.client.playerReports;
    if (!ticketId || !reports || !interaction.guild) {
      await interaction.reply({ content: "This report is no longer available.", flags: MessageFlags.Ephemeral });
      return;
    }

    // A modal cannot follow a defer, so both reads are bounded and fail closed.
    const member: GuildMember | null = interaction.inCachedGuild()
      ? interaction.member
      : await withDeadline(interaction.guild.members.fetch(interaction.user.id), PRE_ACKNOWLEDGEMENT_DEADLINE_MS).catch(() => null);
    if (!hasStaffRole(member)) {
      await interaction.reply({ content: "Only configured staff members can record a verdict.", flags: MessageFlags.Ephemeral });
      return;
    }

    const report = await withDeadline(reports.get(ticketId), PRE_ACKNOWLEDGEMENT_DEADLINE_MS).catch(() => null);
    if (!report || report.guildId !== interaction.guild.id) {
      await interaction.reply({ content: "This report could not be loaded. Try again in a moment.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (report.outcome) {
      await interaction.reply({ content: `A verdict was already recorded by <@${report.resolvedBy ?? "0"}>.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }

    await interaction.showModal(buildVerdictModal(ticketId, report.reportedName));
  },
};

class PlayerReportVerdictButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(handler.customIdPrefix) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

export { PlayerReportVerdictButton };
