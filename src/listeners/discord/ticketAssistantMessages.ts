import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

class TicketAssistantMessages extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.MessageCreate });
  }

  public override async run(message: Message): Promise<void> {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!message.guildId) return;
    if (this.container.client.moduleSwitches?.isPaused("ticket-assistant")) return;
    try {
      await this.container.client.ticketAssistant?.handleMessage(message);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "TICKETS").error("The ticket helper couldn't handle a ticket message.", error);
    }
  }
}

export { TicketAssistantMessages };
