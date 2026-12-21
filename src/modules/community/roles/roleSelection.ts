import type { Client, Guild, GuildMember } from "discord.js";

import { catalogRoleIds, mergeSelfRoles, resolveCatalog, type ResolvedCatalog, type RoleGroup } from "./roleCatalog.js";
import { getDefaultRoleEntries } from "./selfAssignableRoles.js";
import { catalogContext } from "./SelfRoleService.js";

interface RoleChange {
  add: string[];
  remove: string[];
}

/** Roles to add and remove so that, within `allowed`, the member holds exactly `selected`. */
function planRoleChange(heldRoleIds: ReadonlySet<string>, allowed: ReadonlySet<string>, selected: readonly string[]): RoleChange {
  const wanted = new Set(selected.filter((id) => allowed.has(id)));
  return {
    add: [...wanted].filter((id) => !heldRoleIds.has(id)),
    remove: [...allowed].filter((id) => heldRoleIds.has(id) && !wanted.has(id)),
  };
}

async function currentCatalog(client: Client, guild: Guild): Promise<ResolvedCatalog> {
  return client.selfRoles ? client.selfRoles.catalog(guild) : resolveCatalog(mergeSelfRoles(getDefaultRoleEntries(), []), catalogContext(guild));
}

/** The member's panel roles by category, for the My roles button. */
function describeMemberRoles(groups: readonly RoleGroup[], member: Pick<GuildMember, "roles">): string {
  const lines = groups.flatMap((group) => {
    const held = group.roles.filter((role) => member.roles.cache.has(role.roleId));
    return held.length ? [`**${group.name}:** ${held.map((role) => `<@&${role.roleId}>`).join(", ")}`] : [];
  });
  return lines.length ? `## Your roles\n${lines.join("\n")}` : "You don't have any roles from the role panel yet. Pick some from the menus.";
}

function summarizeChange(change: RoleChange): string {
  if (!change.add.length && !change.remove.length) return "Nothing changed; you already had those roles.";
  const mentions = (ids: readonly string[]): string => ids.map((id) => `<@&${id}>`).join(", ");
  return ["Your roles were updated.", change.add.length ? `Added: ${mentions(change.add)}.` : null, change.remove.length ? `Removed: ${mentions(change.remove)}.` : null].filter(Boolean).join(" ");
}

async function applyRoleChange(member: GuildMember, change: RoleChange): Promise<void> {
  if (change.add.length) await member.roles.add(change.add, "Self-assignable role selection");
  if (change.remove.length) await member.roles.remove(change.remove, "Self-assignable role update");
}

export { applyRoleChange, catalogRoleIds, currentCatalog, describeMemberRoles, planRoleChange, summarizeChange, type RoleChange };
