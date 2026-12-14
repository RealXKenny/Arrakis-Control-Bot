import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { EventRsvpUnavailableError } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";
import { EVENT_RSVP_PREFIX, formatRsvpReply, parseRsvpId, rsvpLinkRow } from "../../../modules/community/events/eventRsvp.js";
import { scopedLogger } from "../../../client/logger.js";
import { requestReference } from "../../../modules/system/requestReference.js";

/**
 * Join, Leave and My status under a dashboard community event post, and Leave on an event reminder DM. The dashboard
 * keeps the seats; the member gets a private answer with their status and calendar links.
 */
export class EventRsvpButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(EVENT_RSVP_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const parsed = parseRsvpId(interaction.customId);
    const client = interaction.client.dashboardEvents;
    // Presses come from the community server's event channel or from the member's own reminder DM.
    const allowedPlace = interaction.guildId ? interaction.client.allowedGuildIds.includes(interaction.guildId) : true;
    if (!parsed || !client || !allowedPlace) {
      await interaction.reply({ content: "Event sign-ups aren't available right now. Use the dashboard's Community events page instead.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const result = await client.rsvp(parsed.eventId, interaction.user.id, parsed.action);
      await interaction.editReply({ content: formatRsvpReply(result), components: rsvpLinkRow(result), allowedMentions: { parse: [] } });
    } catch (error: unknown) {
      const reason = error instanceof EventRsvpUnavailableError ? error.reason : "failed";
      if (reason === "failed") scopedLogger(this.container.logger, "EVENTS").warn(`Event sign-up for ${parsed.eventId} failed.`, error);
      const content = reason === "missing"
        ? "This event is no longer published."
        : reason === "busy"
          ? "Lots of sign-ups right now. Wait a few seconds and press the button again."
          : `Event sign-ups aren't available right now. Use the dashboard's Community events page instead.${requestReference(error)}`;
      await interaction.editReply({ content });
    }
  }
}
