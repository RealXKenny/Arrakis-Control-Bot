/**
 * Faction roles (#71), the pure part: which House a character leans to, and what a pass should change.
 *
 * A character's side is read exactly like the dashboard's Atreides vs Harkonnen bar (`features/factions/server/
 * split.ts`): the House it has more reputation with, from `GET /api/players/{id}/factions`; no reputation or a tie is
 * unaligned. Keeping the same rule means a member's role always matches where the bar counts them.
 */
export type House = "atreides" | "harkonnen";
export type FactionSide = House | "unaligned";
export const HOUSES: readonly House[] = ["atreides", "harkonnen"];

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function houseOf(row: Record<string, unknown>): House | null {
  const name = typeof row.faction_name === "string" ? row.faction_name.trim().toLowerCase() : "";
  if (name === "atreides" || name === "harkonnen") return name;
  // The Console's own numbering when the factions table carries no names (same fallback as the dashboard).
  const id = Number(row.faction_id);
  return !name && id === 1 ? "atreides" : !name && id === 2 ? "harkonnen" : null;
}

/** One character's side from its `/factions` reading, or null when the reading is unusable (the member is left as is). */
export function factionSide(raw: unknown): FactionSide | null {
  if (!record(raw) || !record(raw.capabilities) || raw.capabilities.factions !== true || !Array.isArray(raw.rows)) return null;
  const reputation = { atreides: 0, harkonnen: 0 };
  for (const entry of raw.rows) {
    if (!record(entry)) continue;
    const house = houseOf(entry);
    const amount = Number(entry.reputation_amount);
    if (house && Number.isFinite(amount) && amount > reputation[house]) reputation[house] = amount;
  }
  if (reputation.atreides > reputation.harkonnen) return "atreides";
  if (reputation.harkonnen > reputation.atreides) return "harkonnen";
  return "unaligned";
}

/** A member as the pass sees them. `side` is null while their link or reading is unknown: they are not changed. */
export interface FactionPlanMember {
  userId: string;
  /** unlinked: not linked any more, so no faction role. */
  side: FactionSide | "unlinked" | null;
  hidden: boolean;
  roleIds: ReadonlySet<string>;
}

export interface FactionRolePlan {
  /** Houses whose role must be created (not recorded, or recorded but deleted in Discord). */
  create: House[];
  /** Recorded roles to delete in Discord (the feature was turned off). */
  remove: Array<{ house: House; roleId: string }>;
  /** Recorded roles already gone from Discord: forget them before creating new ones. */
  forget: House[];
  members: Array<{ userId: string; add: House | null; removeRoleIds: string[] }>;
}

export function planFactionRoles(input: {
  enabled: boolean;
  managed: ReadonlyArray<{ house: House; roleId: string }>;
  existingRoleIds: ReadonlySet<string>;
  members: readonly FactionPlanMember[];
}): FactionRolePlan {
  const live = input.managed.filter((role) => input.existingRoleIds.has(role.roleId));
  const forget = input.managed.filter((role) => !input.existingRoleIds.has(role.roleId)).map((role) => role.house);
  if (!input.enabled) return { create: [], remove: live.map((role) => ({ house: role.house, roleId: role.roleId })), forget, members: [] };
  const roleOf = new Map(live.map((role) => [role.house, role.roleId]));
  const create = HOUSES.filter((house) => !roleOf.has(house));
  const members: FactionRolePlan["members"] = [];
  for (const member of input.members) {
    if (member.side === null) continue;
    const wanted: House | null = member.hidden || member.side === "unlinked" || member.side === "unaligned" ? null : member.side;
    const removeRoleIds = live.filter((role) => role.house !== wanted && member.roleIds.has(role.roleId)).map((role) => role.roleId);
    const wantedRole = wanted ? roleOf.get(wanted) : undefined;
    // A role still to be created is given on the pass that creates it.
    const add = wanted && (!wantedRole || !member.roleIds.has(wantedRole)) ? wanted : null;
    if (add || removeRoleIds.length) members.push({ userId: member.userId, add, removeRoleIds });
  }
  return { create, remove: [], forget, members };
}
