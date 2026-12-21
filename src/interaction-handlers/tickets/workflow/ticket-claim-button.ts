import { InteractionHandler, InteractionHandlerTypes, container } from "@sapphire/framework";
import { ChannelType, MessageFlags, type ButtonInteraction } from "discord.js";

import { parseTicketId } from "../../../modules/tickets/ticketReview.js";
import { buildTicketCard } from "../../../modules/tickets/ticketService.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

const handler = {
  customId: "ticket-claim",
  customIdPrefix: "ticket-claim:",

  async execute(interaction: ButtonInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const ticketId = parseTicketId(interaction.customId);
    const repository = container.client.tickets;

    if (!ticketId || !repository || !interaction.guild || interaction.channel?.type !== ChannelType.GuildText) {
      await interaction.editReply("This ticket claim is no longer available.");
      return;
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (!hasStaffRole(member)) {
      await interaction.editReply("Only configured staff members can claim tickets.");
      return;
    }

    const current = await repository.findById(ticketId);
    if (!current || current.status !== "open" || current.channelId !== interaction.channelId) {
      await interaction.editReply("This ticket is closed or no longer available.");
      return;
    }

    const claimed = await repository.claim(ticketId, member.id);
    if (!claimed) {
      const latest = await repository.findById(ticketId);
      await interaction.editReply(latest?.claimedBy ? `This ticket is already claimed by <@${latest.claimedBy}>.` : "This ticket could not be claimed.");
      return;
    }

    await interaction.message.edit({ components: [buildTicketCard(claimed)], allowedMentions: { parse: [] } });
    await interaction.editReply(`You are now handling ticket #${claimed.id}.`);
    // A claimed ticket belongs to staff: the AI ticket helper stops answering in it.
    await container.client.ticketAssistant?.onClaimed(claimed, interaction.channel).catch(() => undefined);
    // A claim answers the ticket: its wait alert (#77) no longer fires.
    await container.client.ticketWaits?.onClaimed(interaction.channel.id).catch(() => undefined);
  },
};

class TicketClaimButton extends RateLimitedInteractionHandler<ButtonInteraction> {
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

export { TicketClaimButton };
