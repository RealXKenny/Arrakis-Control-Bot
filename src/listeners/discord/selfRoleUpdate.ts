import { Events, Listener } from "@sapphire/framework";
import type { Role } from "discord.js";

/** Renaming or moving a panel role updates the role panel, since the panel shows Discord's live role names. */
class SelfRoleUpdate extends Listener<typeof Events.GuildRoleUpdate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.GuildRoleUpdate });
  }

  public override async run(previous: Role, role: Role): Promise<void> {
    const service = this.container.client.selfRoles;
    if (!service || (previous.name === role.name && previous.position === role.position && previous.permissions.bitfield === role.permissions.bitfield)) return;
    // The bot's own role moving can make roles assignable or not, so it refreshes the panel too.
    const ownRole = role.guild.members.me?.roles.cache.has(role.id) ?? false;
    if (ownRole || await service.tracks(role.guild.id, role.id)) service.scheduleRefresh();
  }
}

export { SelfRoleUpdate };
