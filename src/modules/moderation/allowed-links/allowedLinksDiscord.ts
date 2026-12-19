import { PermissionFlagsBits, type GuildMember, type Message } from "discord.js";

import { hasStaffRole } from "../../../support/access/staffAccess.js";
import type { LinkMessage } from "./AllowedLinksService.js";

const SNOWFLAKE = /^\d{17,20}$/;

/**
 * `ALLOWED_LINKS_EXEMPT_ROLE_IDS`: comma-separated role ids whose members may post any link in a channel with a rule,
 * besides staff and members with Manage Messages. Throws on an entry that is not a role id.
 */
function loadAllowedLinksExemptRoles(env: NodeJS.ProcessEnv = process.env): string[] {
  const ids = (env.ALLOWED_LINKS_EXEMPT_ROLE_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  const invalid = ids.find((id) => !SNOWFLAKE.test(id));
  if (invalid) throw new Error("ALLOWED_LINKS_EXEMPT_ROLE_IDS must be a comma-separated list of role IDs.");
  return [...new Set(ids)];
}

/**
 * The check's view of a Discord message, or null for messages that are never checked: outside a server the bot
 * serves, from bots, webhooks or the system, or without text.
 */
function linkMessageFrom(message: Message, allowedGuildIds: readonly string[], exemptRoleIds: readonly string[]): LinkMessage | null {
  if (!message.inGuild() || !allowedGuildIds.includes(message.guildId)) return null;
  if (message.author.bot || message.webhookId || message.system || !message.content) return null;
  const member: GuildMember | null = message.member;
  // hasStaffRole is a type guard that would narrow `member` to never after it, so it goes last.
  const exempt = Boolean(member?.permissionsIn(message.channel).has(PermissionFlagsBits.ManageMessages))
    || Boolean(member?.roles.cache.some((role) => exemptRoleIds.includes(role.id)))
    || hasStaffRole(member);
  return {
    guildId: message.guildId,
    channelId: message.channelId,
    parentId: message.channel.isThread() ? message.channel.parentId : null,
    authorId: message.author.id,
    content: message.content,
    exempt,
    remove: async () => {
      await message.delete();
    },
    notify: async (content, lifetimeMs) => {
      if (!message.channel.isSendable()) return;
      const notice = await message.channel.send({ content, allowedMentions: { parse: [], users: [message.author.id] } });
      const timer = setTimeout(() => void notice.delete().catch(() => undefined), lifetimeMs);
      timer.unref?.();
    },
  };
}

export { linkMessageFrom, loadAllowedLinksExemptRoles };
