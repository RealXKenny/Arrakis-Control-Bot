import { Command } from "@sapphire/framework";
import { MessageFlags, type UserContextMenuCommandInteraction } from "discord.js";

import { buildPlayerReportModal } from "../../../modules/tickets/reports/playerReports.js";
import { PRE_ACKNOWLEDGEMENT_DEADLINE_MS, withDeadline } from "../../../shared/async/withDeadline.js";
import { registerUserContextMenuCommand } from "../../../support/commands/registerApplicationCommand.js";

const REPORT_PLAYER_COMMAND = "Report player";
const REPORT_PLAYER_NAMES = { de: "Spieler melden", fr: "Signaler le joueur" } as const;

/** Right-click a member → Apps → Report player: the player report form, with that member filled in. */
async function execute(interaction: UserContextMenuCommandInteraction): Promise<void> {
  const target = interaction.targetUser;
  const { tickets, playerReports } = interaction.client;

  if (!interaction.guild || !tickets || !playerReports) {
    await interaction.reply({ content: "Player reports are not available right now.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (target.id === interaction.user.id || target.bot) {
    await interaction.reply({ content: target.bot ? "Bots cannot be reported. Open a ticket if a bot misbehaves." : "You cannot report yourself.", flags: MessageFlags.Ephemeral });
    return;
  }

  // The modal cannot be deferred. If this pre-check is slow, the ticket service repeats it on submit.
  const existing = await withDeadline(tickets.findActiveForMember(interaction.guild.id, interaction.user.id), PRE_ACKNOWLEDGEMENT_DEADLINE_MS).catch(() => null);
  if (existing) {
    const destination = existing.channelId ? `<#${existing.channelId}>` : "being created";
    await interaction.reply({ content: `You already have an active ticket ${destination}. Add the report there, or close it first.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const name = interaction.targetMember && "displayName" in interaction.targetMember ? interaction.targetMember.displayName : target.globalName ?? target.username;
  await interaction.showModal(buildPlayerReportModal({ id: target.id, name }));
}

class ReportPlayerCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "report-player", description: "Report a member to staff.", preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerUserContextMenuCommand(registry, { name: REPORT_PLAYER_COMMAND, name_localizations: { ...REPORT_PLAYER_NAMES } });
  }

  public override async contextMenuRun(interaction: Command.ContextMenuCommandInteraction): Promise<void> {
    if (interaction.isUserContextMenuCommand()) await execute(interaction);
  }
}

export { REPORT_PLAYER_COMMAND, ReportPlayerCommand, execute };
