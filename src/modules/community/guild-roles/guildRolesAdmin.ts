import type { Guild } from "discord.js";

import { GUILD_ROLES_MIN_MEMBERS_LIMIT } from "../../../infrastructure/config/guildRoles.js";
import type { GuildRolePassResult, GuildRoleService } from "./GuildRoleService.js";

/**
 * `/roles guilds` (#70): staff turn guild roles on or off for this server, set the smallest guild that gets a role, run
 * a pass now or see the state. Manage Roles is checked by `/roles` itself at execution. Replies are English; the
 * interaction localization translates them.
 */
export type GuildRolesAction = "status" | "on" | "off" | "sync";

export function describePass(result: GuildRolePassResult): string {
  switch (result.status) {
    case "busy": return "A guild role update is already running. Try again in a minute.";
    case "off": return "Guild roles are off on this bot (`GUILD_ROLES`).";
    case "no-permission": return "I need the Manage Roles permission to keep guild roles.";
    case "console-unavailable": return "The game server's guild list couldn't be read, so nothing was changed. Try again shortly.";
    default: {
      const pending = result.pending === 1 ? " 1 change will follow on the next update." : result.pending ? ` ${result.pending} changes will follow on the next update.` : "";
      return `Guild roles updated: ${result.created} created, ${result.renamed} renamed, ${result.deleted} deleted, ${result.added} given and ${result.removed} taken.${pending}`;
    }
  }
}

/** Runs one `/roles guilds` action and returns the private reply. */
export async function runGuildRolesAction(
  service: GuildRoleService | undefined,
  guild: Guild,
  actorId: string,
  action: GuildRolesAction,
  minMembers: number | null,
): Promise<string> {
  if (!service || service.mode === "off") return "Guild roles are off on this bot. Set `GUILD_ROLES=on` and restart to use them.";
  if (service.mode === "remove") return "Guild roles are being removed (`GUILD_ROLES=remove`). Set `GUILD_ROLES=on` and restart to use them again.";
  if (minMembers !== null && (!Number.isInteger(minMembers) || minMembers < 1 || minMembers > GUILD_ROLES_MIN_MEMBERS_LIMIT)) {
    return `The smallest guild size must be from 1 to ${GUILD_ROLES_MIN_MEMBERS_LIMIT} members.`;
  }
  const current = await service.effectiveSettings(guild.id);
  if (action === "on" || action === "off" || minMembers !== null) {
    const enabled = action === "on" ? true : action === "off" ? false : current.stored.enabled;
    await service.saveSettings(guild.id, { enabled, minMembers: minMembers ?? current.stored.minMembers }, actorId);
  }
  if (action === "status") {
    const settings = await service.effectiveSettings(guild.id);
    const { lastResult, lastPassAt } = service.status();
    const last = lastResult && lastPassAt ? `\n-# Last update <t:${Math.floor(lastPassAt / 1000)}:R>.\n-# ${describePass(lastResult)}` : "";
    return `${settings.enabled ? "Guild roles are on." : "Guild roles are off for this server."}\nGuilds with at least ${settings.minMembers} members get a role.${last}`;
  }
  if (action === "off") {
    const result = await service.run(guild);
    return `Guild roles are off. ${describePass(result)}`;
  }
  // on, sync, or a new minimum: run a pass now so staff see the result.
  const result = await service.run(guild);
  return describePass(result);
}
