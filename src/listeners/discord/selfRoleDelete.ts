import { Events, Listener } from "@sapphire/framework";
import type { Role } from "discord.js";

/** A deleted panel role leaves the role panel on its own; its saved row stays, so `/roles list` still names it. */
class SelfRoleDelete extends Listener<typeof Events.GuildRoleDelete> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.GuildRoleDelete });
  }

  public override async run(role: Role): Promise<void> {
    const service = this.container.client.selfRoles;
    if (service && await service.tracks(role.guild.id, role.id)) service.scheduleRefresh();
  }
}

export { SelfRoleDelete };
