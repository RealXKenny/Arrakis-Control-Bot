import { Events, Listener } from "@sapphire/framework";
import type { Message, PartialMessage } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

class MessageArchiveDelete extends Listener<typeof Events.MessageDelete> {
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageDelete }); }
  public override async run(message: Message | PartialMessage): Promise<void> {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!message.guildId) return;
    try {
      await this.container.client.messageArchive?.deleted(message);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "MESSAGE ARCHIVE").error("Unable to archive a deleted Discord message.", error);
    }
  }
}

export { MessageArchiveDelete };
