import { PermissionFlagsBits, PermissionsBitField, type PermissionResolvable } from "discord.js";

import type { StoredSelfRole } from "../../../infrastructure/database/roles/SelfRoleRepository.js";
import { DEFAULT_CATEGORIES, type SelfRoleEntry } from "./selfAssignableRoles.js";


/** The parts of a live Discord role the catalog needs. */
interface RoleSnapshot {
  id: string;
  name: string;
  managed: boolean;
  position: number;
  permissions: bigint;
}

interface CatalogContext {
  guildId: string;
  role(roleId: string): RoleSnapshot | undefined;
  /** Position of the bot's highest role; it can only assign roles below it. */
  botHighestPosition: number;
  botCanManageRoles: boolean;
  /** Staff tier roles are never self-assignable, even when someone adds them. */
  protectedRoleIds: ReadonlySet<string>;
}

type UnavailableReason = "missing" | "managed" | "everyone" | "too-high" | "no-permission" | "elevated" | "staff" | "overflow";

interface ResolvedRole {
  roleId: string;
  label: string;
  emoji: string | null;
  description: string | null;
  source: SelfRoleEntry["source"];
  minLevel?: number;
}

interface RoleGroup {
  key: string;
  name: string;
  roles: ResolvedRole[];
}

interface ResolvedCatalog {
  groups: RoleGroup[];
  unavailable: { roleId: string; category: string; reason: UnavailableReason }[];
}

/** Each category is one select menu: 24 roles leave room for its "None" option within Discord's 25. */
const MAX_ROLES_PER_GROUP = 24;
/** Three components per category keeps the whole panel under Discord's 40-component limit. */
const MAX_GROUPS = 8;
const MAX_CATEGORY_LENGTH = 40;
/** Option labels count toward Discord's 4,000-character limit for the whole post, so the panel holds at most 70 roles. */
const MAX_TOTAL_ROLES = 70;

/** Permissions that turn a self-assigned role into a staff power; such roles are never offered. */
const ELEVATED_PERMISSIONS: PermissionResolvable[] = [
  PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ManageThreads, PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageGuildExpressions, PermissionFlagsBits.ManageEvents, PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.MentionEveryone, PermissionFlagsBits.MuteMembers, PermissionFlagsBits.DeafenMembers,
  PermissionFlagsBits.MoveMembers, PermissionFlagsBits.ViewAuditLog,
];
const ELEVATED = new PermissionsBitField(ELEVATED_PERMISSIONS).bitfield;

function hasElevatedPermissions(permissions: bigint): boolean {
  return (permissions & ELEVATED) !== 0n;
}

/** Trimmed, single-spaced category name, or null when it is empty or too long. */
function normalizeCategory(value: string): string | null {
  const name = value.replace(/\s+/g, " ").trim();
  return name && name.length <= MAX_CATEGORY_LENGTH ? name : null;
}

/** Stable custom ID part for a category, such as `playstyle` or `game-nights`. */
function categoryKey(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return slug || "roles";
}

/** Built-in roles first in their order, then roles staff added; a stored row overrides or hides a built-in one. */
function mergeSelfRoles(defaults: readonly SelfRoleEntry[], stored: readonly StoredSelfRole[]): SelfRoleEntry[] {
  const overrides = new Map(stored.map((row) => [row.roleId, row]));
  const merged: SelfRoleEntry[] = [];
  const seen = new Set<string>();
  for (const entry of defaults) {
    seen.add(entry.roleId);
    const row = overrides.get(entry.roleId);
    if (row?.hidden) continue;
    merged.push(row ? { ...entry, category: row.category, emoji: row.emoji ?? entry.emoji, description: row.description ?? entry.description, ...(row.minLevel ? { minLevel: row.minLevel } : {}) } : entry);
  }
  const added = stored.filter((row) => !row.hidden && !seen.has(row.roleId)).sort((a, b) => a.position - b.position);
  for (const row of added) {
    seen.add(row.roleId);
    merged.push({ roleId: row.roleId, category: row.category, emoji: row.emoji, description: row.description, source: "custom", ...(row.minLevel ? { minLevel: row.minLevel } : {}) });
  }
  return merged;
}

function unavailableReason(entry: SelfRoleEntry, context: CatalogContext): UnavailableReason | null {
  if (entry.roleId === context.guildId) return "everyone";
  if (context.protectedRoleIds.has(entry.roleId)) return "staff";
  const role = context.role(entry.roleId);
  if (!role) return "missing";
  if (role.managed) return "managed";
  if (hasElevatedPermissions(role.permissions)) return "elevated";
  if (!context.botCanManageRoles) return "no-permission";
  if (role.position >= context.botHighestPosition) return "too-high";
  return null;
}

function groupOrder(name: string): number {
  const index = DEFAULT_CATEGORIES.findIndex((category) => category.toLowerCase() === name.toLowerCase());
  return index === -1 ? DEFAULT_CATEGORIES.length : index;
}

/**
 * Checks every entry against the live guild and groups what members may pick. Role names come from
 * Discord, so renaming a role renames it on the panel. Built-in categories come first, then the
 * others in the order their first role was added.
 */
function resolveCatalog(entries: readonly SelfRoleEntry[], context: CatalogContext): ResolvedCatalog {
  const groups = new Map<string, RoleGroup>();
  const unavailable: ResolvedCatalog["unavailable"] = [];
  let shown = 0;
  for (const entry of entries) {
    const reason = unavailableReason(entry, context);
    if (reason) {
      unavailable.push({ roleId: entry.roleId, category: entry.category, reason });
      continue;
    }
    const key = categoryKey(entry.category);
    let group = groups.get(key);
    if (!group) {
      group = { key, name: entry.category, roles: [] };
      groups.set(key, group);
    }
    if (group.roles.length >= MAX_ROLES_PER_GROUP || shown >= MAX_TOTAL_ROLES) {
      unavailable.push({ roleId: entry.roleId, category: entry.category, reason: "overflow" });
      continue;
    }
    shown += 1;
    group.roles.push({ roleId: entry.roleId, label: context.role(entry.roleId)!.name, emoji: entry.emoji, description: entry.description, source: entry.source, ...(entry.minLevel ? { minLevel: entry.minLevel } : {}) });
  }
  const ordered = [...groups.values()].map((group, index) => ({ group, index })).sort((a, b) => groupOrder(a.group.name) - groupOrder(b.group.name) || a.index - b.index).map(({ group }) => group);
  for (const group of ordered.slice(MAX_GROUPS)) {
    for (const role of group.roles) unavailable.push({ roleId: role.roleId, category: group.name, reason: "overflow" });
  }
  return { groups: ordered.slice(0, MAX_GROUPS), unavailable };
}

function catalogRoleIds(groups: readonly RoleGroup[]): Set<string> {
  return new Set(groups.flatMap((group) => group.roles.map((role) => role.roleId)));
}

/** Changes whenever anything the panel shows changes, so the post is only edited then. */
function catalogRenderKey(groups: readonly RoleGroup[]): string {
  return JSON.stringify(groups.map((group) => [group.key, group.name, group.roles.map((role) => [role.roleId, role.label, role.emoji, role.description, ...(role.minLevel ? [role.minLevel] : [])])]));
}

export {
  MAX_CATEGORY_LENGTH,
  MAX_GROUPS,
  MAX_ROLES_PER_GROUP,
  MAX_TOTAL_ROLES,
  catalogRenderKey,
  catalogRoleIds,
  categoryKey,
  hasElevatedPermissions,
  mergeSelfRoles,
  normalizeCategory,
  resolveCatalog,
  type CatalogContext,
  type ResolvedCatalog,
  type ResolvedRole,
  type RoleGroup,
  type RoleSnapshot,
  type StoredSelfRole,
  type UnavailableReason,
};
