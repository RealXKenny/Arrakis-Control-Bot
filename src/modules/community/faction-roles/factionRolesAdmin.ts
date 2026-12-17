import type { Guild } from "discord.js";

import type { FactionRolePassResult, FactionRoleService } from "./FactionRoleService.js";

/**
 * `/roles factions` (#71): staff turn faction roles on or off for this server, run a pass now or see the state. Manage
 * Roles is checked by `/roles` itself at execution. Replies are English; the interaction localization translates them.
 */
export type FactionRolesAction = "status" | "on" | "off" | "sync";

export function describeFactionPass(result: FactionRolePassResult): string {
  switch (result.status) {
    case "busy": return "A faction role update is already running. Try again in a minute.";
    case "off": return "Faction roles are off on this bot (`FACTION_ROLES`).";
    case "no-permission": return "I need the Manage Roles permission to keep faction roles.";
    default: {
      const pending = result.pending === 1 ? " 1 change will follow on the next update." : result.pending ? ` ${result.pending} changes will follow on the next update.` : "";
      return `Faction roles updated: ${result.created} created, ${result.deleted} deleted, ${result.added} given and ${result.removed} taken.${pending}`;
    }
  }
}

/** Runs one `/roles factions` action and returns the private reply. */
export async function runFactionRolesAction(service: FactionRoleService | undefined, guild: Guild, actorId: string, action: FactionRolesAction): Promise<string> {
  if (!service || service.mode === "off") return "Faction roles are off on this bot. Set `FACTION_ROLES=on` and restart to use them.";
  if (service.mode === "remove") return "Faction roles are being removed (`FACTION_ROLES=remove`). Set `FACTION_ROLES=on` and restart to use them again.";
  if (action === "on" || action === "off") await service.saveEnabled(guild.id, action === "on", actorId);
  if (action === "status") {
    const { lastResult, lastPassAt } = service.status();
    const last = lastResult && lastPassAt ? `\n-# Last update <t:${Math.floor(lastPassAt / 1000)}:R>.\n-# ${describeFactionPass(lastResult)}` : "";
    return `${(await service.enabled(guild.id)) ? "Faction roles are on." : "Faction roles are off for this server."}\nLinked members get the Atreides or Harkonnen role for the House they have more reputation with. Members can hide theirs with \`/factions role:Hide my faction role\`.${last}`;
  }
  const result = await service.run(guild);
  return action === "off" ? `Faction roles are off. ${describeFactionPass(result)}` : describeFactionPass(result);
}
