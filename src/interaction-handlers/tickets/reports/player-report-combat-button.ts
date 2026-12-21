import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { formatCombatLog, parseReportTicketId, summarizeCombat } from "../../../modules/tickets/reports/playerReports.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

const handler = {
  customIdPrefix: "player-report:combat:",

  /** Staff only, private: the reported character's recorded PvP from the Console. */
  async execute(interaction: ButtonInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const ticketId = parseReportTicketId(interaction.customId);
    const reports = container.client.playerReports;
    if (!ticketId || !reports || !interaction.guild) {
      await interaction.editReply("This report is no longer available.");
      return;
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (!hasStaffRole(member)) {
      await interaction.editReply("Only configured staff members can read the combat log.");
      return;
    }

    const report = await reports.get(ticketId);
    if (!report || report.guildId !== interaction.guild.id) {
      await interaction.editReply("This report is no longer available.");
      return;
    }

    try {
      const response = await container.client.duneApi.call("GET", "/api/players/combat", { query: { leaderboardLimit: "all", killsLimit: 50 } });
      const text = formatCombatLog(report.reportedName, summarizeCombat(response, report.reportedName));
      await interaction.editReply({ content: truncateDiscordText(text, 2_000), allowedMentions: { parse: [] } });
    } catch (error) {
      scopedLogger(container.logger, "TICKETS").debug(`Report #${ticketId}: combat log unavailable: ${error instanceof Error ? error.message : String(error)}`);
      await interaction.editReply("The Console's combat history could not be read right now. Try again in a minute.");
    }
  },
};

class PlayerReportCombatButton extends RateLimitedInteractionHandler<ButtonInteraction> {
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

export { PlayerReportCombatButton };
