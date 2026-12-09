import { Events, Listener } from "@sapphire/framework";
import type { Guild, GuildAuditLogsEntry } from "discord.js";

/** Forwards bans, kicks, timeouts and AutoMod actions to the dashboard's member histories (needs View Audit Log). */
class GuildAuditLogEntryCreate extends Listener<typeof Events.GuildAuditLogEntryCreate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.GuildAuditLogEntryCreate });
  }

  public override run(entry: GuildAuditLogsEntry, guild: Guild): void {
    const { client } = this.container;
    client.moderationFeed?.record(entry, guild, client.user?.id ?? null);
  }
}

export { GuildAuditLogEntryCreate };
