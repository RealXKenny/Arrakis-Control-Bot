import type { ManagedGuildRole } from "../../../infrastructure/database/roles/GuildRoleRepository.js";
import { styledGuildRoleName } from "./guildRoleStyle.js";

/**
 * Guild roles (#70), the pure part: from a fresh Console reading of the in-game guilds, the members' player links and
 * the roles the bot already made, decide what to create, rename, delete and change on members. No I/O, so every rule
 * is tested on its own.
 *
 * Rules:
 * - A guild gets a role only when it has at least `minMembers` in-game members and at least one linked Discord member,
 *   so a server full of tiny or Discord-less guilds does not fill up with roles.
 * - A member whose link state is unknown (never read, or the read failed) is left exactly as they are, and a role they
 *   hold is not deleted because of them. Nobody loses a role because the link service had a bad minute.
 * - Only roles in `managed` are ever touched; staff-made roles with the same name are not.
 */
export interface GameGuild {
  id: string;
  name: string;
  /** Player IDs on the guild roster (pawn or controller IDs, as the Console lists them). */
  playerIds: ReadonlySet<string>;
}

export type MemberLink =
  | { state: "linked"; playerIds: readonly string[] }
  | { state: "unlinked" }
  | { state: "unknown" };

export interface PlanMember {
  userId: string;
  link: MemberLink;
  /** The member's current role IDs. */
  roleIds: ReadonlySet<string>;
}

export interface GuildRolePlanInput {
  enabled: boolean;
  minMembers: number;
  guilds: readonly GameGuild[];
  members: readonly PlanMember[];
  managed: readonly ManagedGuildRole[];
  /** Managed role IDs that still exist in Discord; a recorded role missing here is forgotten and made again. */
  existingRoleIds: ReadonlySet<string>;
  /** `GUILD_ROLES_EMOJI`: role names are `<emoji>・<guild name>`; null (or left out) for the guild name alone. */
  emoji?: string | null;
}

export interface MemberChange {
  userId: string;
  /** In-game guild whose role the member should get (its role may be created in the same pass). */
  addGuildId: string | null;
  removeRoleIds: string[];
}

export interface GuildRolePlan {
  create: Array<{ gameGuildId: string; name: string }>;
  rename: Array<{ gameGuildId: string; roleId: string; name: string }>;
  /** Roles to delete in Discord and forget. */
  remove: ManagedGuildRole[];
  /** Recorded roles that are already gone from Discord: only forgotten. */
  forget: ManagedGuildRole[];
  members: MemberChange[];
}

/**
 * A guild role's name: Discord's role name limit, no leading/trailing spaces or line breaks from the game, and the
 * server's `emoji・Name` style when an emoji is set. Changing `GUILD_ROLES_EMOJI` renames every role on the next passes.
 */
export function guildRoleName(name: string, emoji: string | null = null): string {
  return styledGuildRoleName(name, emoji);
}

/** The guild a linked member belongs to: the first eligible guild whose roster lists one of their player IDs. */
function guildOf(link: MemberLink, eligible: readonly GameGuild[]): GameGuild | null {
  if (link.state !== "linked") return null;
  return eligible.find((guild) => link.playerIds.some((id) => guild.playerIds.has(id))) ?? null;
}

export function planGuildRoles(input: GuildRolePlanInput): GuildRolePlan {
  const forget = input.managed.filter((role) => !input.existingRoleIds.has(role.roleId));
  const live = input.managed.filter((role) => input.existingRoleIds.has(role.roleId));
  const liveIds = new Set(live.map((role) => role.roleId));

  if (!input.enabled) {
    // Turned off: every role the feature made goes. Deleting a role takes it off every member at once.
    return { create: [], rename: [], remove: live, forget, members: [] };
  }

  const eligible = input.guilds.filter((guild) => guild.playerIds.size >= input.minMembers);
  const wanted = new Map<string, string>(); // userId → game guild id
  const needed = new Set<string>();
  for (const member of input.members) {
    const guild = guildOf(member.link, eligible);
    if (guild) {
      wanted.set(member.userId, guild.id);
      needed.add(guild.id);
    }
  }
  // A role held by someone whose link is unknown stays while its guild is still eligible.
  const eligibleIds = new Set(eligible.map((guild) => guild.id));
  for (const member of input.members) {
    if (member.link.state !== "unknown") continue;
    for (const role of live) if (member.roleIds.has(role.roleId) && eligibleIds.has(role.gameGuildId)) needed.add(role.gameGuildId);
  }

  const byGuild = new Map(live.map((role) => [role.gameGuildId, role]));
  const names = new Map(input.guilds.map((guild) => [guild.id, guildRoleName(guild.name, input.emoji ?? null)]));
  const create = [...needed].filter((id) => !byGuild.has(id)).map((id) => ({ gameGuildId: id, name: names.get(id) ?? "Guild" }));
  const rename = live
    .filter((role) => needed.has(role.gameGuildId) && names.has(role.gameGuildId) && names.get(role.gameGuildId) !== role.name)
    .map((role) => ({ gameGuildId: role.gameGuildId, roleId: role.roleId, name: names.get(role.gameGuildId)! }));
  const remove = live.filter((role) => !needed.has(role.gameGuildId));
  const removed = new Set(remove.map((role) => role.roleId));

  const members: MemberChange[] = [];
  for (const member of input.members) {
    if (member.link.state === "unknown") continue;
    const target = wanted.get(member.userId) ?? null;
    const targetRole = target ? byGuild.get(target)?.roleId ?? null : null;
    // Roles being deleted leave members on their own; only other managed roles are taken off by hand.
    const removeRoleIds = [...member.roleIds].filter((id) => liveIds.has(id) && id !== targetRole && !removed.has(id));
    const addGuildId = target && !(targetRole && member.roleIds.has(targetRole)) ? target : null;
    if (addGuildId || removeRoleIds.length) members.push({ userId: member.userId, addGuildId, removeRoleIds });
  }
  return { create, rename, remove, forget, members };
}
