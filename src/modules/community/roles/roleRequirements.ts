import type { ResolvedRole } from "./roleCatalog.js";

/**
 * The picked roles a member may not add yet (#198): those with a level requirement above theirs. A role they already
 * hold is never taken away by a requirement added later.
 */
function lockedRoles(roles: readonly ResolvedRole[], selected: ReadonlySet<string>, held: ReadonlySet<string>, level: number): ResolvedRole[] {
  return roles.filter((role) => selected.has(role.roleId) && !held.has(role.roleId) && (role.minLevel ?? 0) > level);
}

export { lockedRoles };
