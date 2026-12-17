import type { GuildChatChannel } from "../../../infrastructure/database/chat/GuildChatChannelRepository.js";
import type { ManagedGuildRole } from "../../../infrastructure/database/roles/GuildRoleRepository.js";
import { plainGuildName, STYLE_SEPARATOR } from "../../community/guild-roles/guildRoleStyle.js";

/**
 * Guild chat channels (#81), pure rules: which channels to create, keep or remove for the guild roles (#70) the bot
 * keeps, and the channel name for a guild. The A–Z order inside the category uses `planOrder` from the guild roles'
 * style module, so roles and channels sort the same way.
 */

/**
 * A guild's channel name. Discord text channel names are lowercase with no spaces; within that the server's
 * `emoji・name` style is kept (`🛡️・sand-walkers`, like `💬・general`). Without an emoji the old `guild-<name>` form.
 * Cut to Discord's 100 characters by code point.
 *
 * @param roleName the guild role's name, styled (`🛡️・Sand Walkers`) or not; the emoji prefix is dropped first.
 */
function guildChatChannelName(roleName: string, emoji: string | null = null): string {
  const slug = plainGuildName(roleName, emoji)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90)
    .replace(/-+$/g, "");
  return [...(emoji ? `${emoji}${STYLE_SEPARATOR}${slug || "guild"}` : `guild-${slug || "chat"}`)].slice(0, 100).join("");
}

interface GuildChatChannelPlan {
  /** Guild roles with no channel yet. */
  create: ManagedGuildRole[];
  /** Channels whose guild still has a role, with that role. */
  keep: { channel: GuildChatChannel; role: ManagedGuildRole }[];
  /** Channels whose guild no longer has a role (disbanded, or below the size limit). */
  remove: GuildChatChannel[];
}

/**
 * Plans one pass. A role the server no longer has (deleted by hand, or not created yet) gets no new channel and its
 * existing channel is kept untouched: the guild roles pass recreates the role, and the next pass catches up.
 */
function planGuildChatChannels(roles: readonly ManagedGuildRole[], channels: readonly GuildChatChannel[], rolePresent: (roleId: string) => boolean): GuildChatChannelPlan {
  const roleByGuild = new Map(roles.map((role) => [role.gameGuildId, role]));
  const channelGuilds = new Set(channels.map((channel) => channel.gameGuildId));
  const plan: GuildChatChannelPlan = { create: [], keep: [], remove: [] };
  for (const channel of channels) {
    const role = roleByGuild.get(channel.gameGuildId);
    if (!role) plan.remove.push(channel);
    else if (rolePresent(role.roleId)) plan.keep.push({ channel, role });
  }
  for (const role of roles) if (!channelGuilds.has(role.gameGuildId) && rolePresent(role.roleId)) plan.create.push(role);
  return plan;
}

export { guildChatChannelName, planGuildChatChannels, type GuildChatChannelPlan };
