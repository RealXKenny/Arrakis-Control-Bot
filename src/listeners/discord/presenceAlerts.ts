import { Events, Listener } from "@sapphire/framework";
import type { Presence } from "discord.js";

import { scopedLogger } from "../../client/logger.js";

/** Feeds presence changes of watched accounts to the offline alerts. Discord only sends these with the presence intent. */
class PresenceAlerts extends Listener<typeof Events.PresenceUpdate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.PresenceUpdate });
  }

  public override run(_previous: Presence | null, presence: Presence): void {
    const alerts = this.container.client.presenceAlerts;
    if (!alerts) return;
    try {
      alerts.handle({ userId: presence.userId, guildId: presence.guild?.id ?? null, status: presence.status, username: presence.user?.username ?? null });
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "PRESENCE ALERTS").error("Unable to handle a presence update.", error);
    }
  }
}

export { PresenceAlerts };
