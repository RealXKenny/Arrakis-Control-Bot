import { escapeMarkdown, type Guild, type GuildMember, type Role } from "discord.js";

import { DISCORD_LIMITS, truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { getConfiguredStaffRoleIds } from "../../../support/access/staffAccess.js";
import { MAX_GROUPS, MAX_ROLES_PER_GROUP, MAX_TOTAL_ROLES, categoryKey, hasElevatedPermissions, type ResolvedCatalog, type UnavailableReason } from "./roleCatalog.js";

const MAX_DESCRIPTION_LENGTH = 100;
const UNICODE_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\u{FE0F}|\u{200D}|\u{20E3}|\p{Emoji_Modifier}|\p{Extended_Pictographic}|\p{Regional_Indicator})*$|^[0-9#*]\u{FE0F}?\u{20E3}$/u;
const CUSTOM_EMOJI = /^<a?:\w{2,32}:\d{17,20}>$/;

/** A single Unicode emoji or a `<:name:id>` server emoji, or null when the text is neither. */
function normalizeEmoji(value: string | null): string | null | undefined {
  if (value === null) return null;
  const emoji = value.trim();
  if (!emoji) return null;
  return UNICODE_EMOJI.test(emoji) || CUSTOM_EMOJI.test(emoji) ? emoji : undefined;
}

function normalizeDescription(value: string | null): string | null {
  const description = value?.replace(/\s+/g, " ").trim();
  return description ? description.slice(0, MAX_DESCRIPTION_LENGTH) : null;
}

/**
 * Why `actor` may not put `role` on the panel, or null when they may. Members could give themselves any
 * role on the panel, so it must be a plain community role below both the bot and the person adding it.
 */
function refuseRole(role: Pick<Role, "id" | "name" | "managed" | "position"> & { permissions: { bitfield: bigint } }, guild: Pick<Guild, "id" | "ownerId">, actor: Pick<GuildMember, "id"> & { roles: { highest: { position: number } } }, botHighestPosition: number): string | null {
  if (role.id === guild.id) return "Everyone already has @everyone.";
  if (role.managed) return "That role belongs to an integration or bot, so Discord won't let anyone assign it.";
  if (getConfiguredStaffRoleIds().includes(role.id)) return "Staff roles can't be self-assignable.";
  if (hasElevatedPermissions(role.permissions.bitfield)) return "That role has moderation or management permissions, so it can't be self-assignable.";
  if (role.position >= botHighestPosition) return "That role is above my highest role. Move my role above it in Server Settings > Roles first.";
  if (actor.id !== guild.ownerId && role.position >= actor.roles.highest.position) return "You can only add roles that are below your own highest role.";
  return null;
}

/** Refuses a ninth category or a 25th role in one category, which the panel could not show. */
function refuseCapacity(catalog: ResolvedCatalog, category: string, roleId: string): string | null {
  const key = categoryKey(category);
  const group = catalog.groups.find((candidate) => candidate.key === key);
  if (group?.roles.some((role) => role.roleId === roleId)) return null;
  if (!group && catalog.groups.length >= MAX_GROUPS) return `The panel already has ${MAX_GROUPS} groups. Put this role in one of them.`;
  if (catalog.groups.reduce((total, candidate) => total + candidate.roles.length, 0) >= MAX_TOTAL_ROLES) return `The panel already shows ${MAX_TOTAL_ROLES} roles, the most that fit in one post. Take one off first.`;
  if (group && group.roles.length >= MAX_ROLES_PER_GROUP) return `**${escapeMarkdown(group.name)}** already has ${MAX_ROLES_PER_GROUP} roles. Use another group.`;
  return null;
}

const REASON_TEXT: Record<UnavailableReason, string> = {
  missing: "deleted from Discord",
  managed: "managed by an integration",
  everyone: "@everyone can't be assigned",
  "too-high": "above my highest role",
  "no-permission": "I'm missing Manage Roles",
  elevated: "has moderation or management permissions",
  staff: "a staff role",
  overflow: "doesn't fit on the panel",
};

/** The `/roles list` text: every group with its roles, then roles left off and why. */
function describeCatalog(catalog: ResolvedCatalog): string {
  const sections = catalog.groups.map((group) => `### ${escapeMarkdown(group.name)}\n${group.roles.map((role) => `- ${role.emoji ? `${role.emoji} ` : ""}<@&${role.roleId}>${role.source === "env" ? " (built in)" : ""}${role.minLevel ? ` · level ${role.minLevel}+` : ""}`).join("\n")}`);
  const missing = catalog.unavailable.map((entry) => `- <@&${entry.roleId}> (${escapeMarkdown(entry.category)}): ${REASON_TEXT[entry.reason]}`);
  const body = sections.length ? sections.join("\n") : "No roles are on the panel yet. Add one with `/roles add`.";
  return truncateDiscordText(`## Role panel\n${body}${missing.length ? `\n### Not shown\n${missing.join("\n")}` : ""}`, DISCORD_LIMITS.messageContent);
}

export { MAX_DESCRIPTION_LENGTH, describeCatalog, normalizeDescription, normalizeEmoji, refuseCapacity, refuseRole };
