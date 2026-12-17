import type { GuildChatChannel } from "../../../infrastructure/database/chat/GuildChatChannelRepository.js";
import type { ManagedGuildRole } from "../../../infrastructure/database/roles/GuildRoleRepository.js";

/**
 * Guild chat channels (#81), pure rules: which channels to create, keep or remove for the guild roles (#70) the bot
 * keeps, and the channel name for a guild.
 */

/** Discord text channel names: lowercase, no spaces, at most 100 characters. */
function guildChatChannelName(guildName: string): string {
  const slug = guildName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90)
    .replace(/-+$/g, "");
  return `guild-${slug || "chat"}`;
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
