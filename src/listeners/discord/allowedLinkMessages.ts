import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";

import { scopedLogger } from "../../client/logger.js";
import { linkMessageFrom } from "../../modules/moderation/allowed-links/allowedLinksDiscord.js";

/** Allowed links per channel (#108): checks new messages. */
export class AllowedLinkMessages extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageCreate }); }

  public override async run(message: Message): Promise<void> {
    const { allowedLinks, allowedGuildIds, allowedLinksExemptRoles } = this.container.client;
    if (!allowedLinks) return;
    const input = linkMessageFrom(message, allowedGuildIds, allowedLinksExemptRoles ?? []);
    if (!input) return;
    try { await allowedLinks.handle(input); }
    catch (error: unknown) { scopedLogger(this.container.logger, "ALLOWED LINKS").error("Unable to check a message for allowed links.", error); }
  }
}
