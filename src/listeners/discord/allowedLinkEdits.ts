import { Events, Listener } from "@sapphire/framework";
import type { Message, PartialMessage } from "discord.js";

import { scopedLogger } from "../../client/logger.js";
import { linkMessageFrom } from "../../modules/moderation/allowed-links/allowedLinksDiscord.js";

/** Allowed links per channel (#108): checks edits, so a link cannot be added after the message was posted. */
export class AllowedLinkEdits extends Listener<typeof Events.MessageUpdate> {
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageUpdate }); }

  public override async run(previous: Message | PartialMessage, next: Message | PartialMessage): Promise<void> {
    const { allowedLinks, allowedGuildIds, allowedLinksExemptRoles } = this.container.client;
    if (!allowedLinks || !allowedLinks.ruleFor(next.channelId, next.channel?.isThread() ? next.channel.parentId : null)) return;
    if (!previous.partial && previous.content === next.content) return;
    try {
      const message = next.partial ? await next.fetch() : next;
      const input = linkMessageFrom(message, allowedGuildIds, allowedLinksExemptRoles ?? []);
      if (input) await allowedLinks.handle(input);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "ALLOWED LINKS").error("Unable to check an edited message for allowed links.", error);
    }
  }
}
