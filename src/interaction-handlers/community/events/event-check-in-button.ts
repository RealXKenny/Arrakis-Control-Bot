import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { EventCheckInUnavailableError } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";
import { EVENT_CHECK_IN_PREFIX, formatCheckInReply, parseCheckInId } from "../../../modules/community/events/eventCheckIn.js";
import { scopedLogger } from "../../../client/logger.js";
import { requestReference } from "../../../modules/system/requestReference.js";

/**
 * Check in under an event's check-in post (#105). The dashboard decides: it marks the presser present when they signed
 * up and check-in is open, and answers what happened. The member gets a private answer. Only presses in a server the
 * bot serves count, and the user id sent is always the presser's own.
 */
export class EventCheckInButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(EVENT_CHECK_IN_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const eventId = parseCheckInId(interaction.customId);
    const client = interaction.client.dashboardEvents;
    const allowedPlace = interaction.guildId !== null && interaction.client.allowedGuildIds.includes(interaction.guildId);
    if (!eventId || !client || !allowedPlace) {
      await interaction.reply({ content: "Check-in isn't available right now. Ask staff to mark your attendance.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const result = await client.checkIn(eventId, interaction.user.id);
      await interaction.editReply({ content: formatCheckInReply(result), allowedMentions: { parse: [] } });
    } catch (error: unknown) {
      const reason = error instanceof EventCheckInUnavailableError ? error.reason : "failed";
      if (reason === "failed") scopedLogger(this.container.logger, "EVENTS").warn(`Event check-in for ${eventId} failed.`, error);
      const content = reason === "missing"
        ? "This event is no longer published."
        : reason === "busy"
          ? "Lots of check-ins right now. Wait a few seconds and press the button again."
          : `Check-in isn't available right now. Ask staff to mark your attendance.${requestReference(error)}`;
      await interaction.editReply({ content });
    }
  }
}
