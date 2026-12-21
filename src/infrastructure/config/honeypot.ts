type HoneypotAction = "softban" | "ban" | "timeout" | "log";

interface HoneypotConfig {
  guildId: string;
  channelId: string;
  logChannelId: string;
  /** softban bans and unbans at once, so Discord deletes the member's recent messages but they can rejoin. */
  action: HoneypotAction;
  timeoutMinutes: number;
  /** How far back Discord deletes the caught member's messages on ban/softban (0 keeps them). */
  deleteMessageMinutes: number;
  /** Time the member out for an hour before a ban/softban; the timeout survives leaving and rejoining. */
  timeoutFirst: boolean;
  /** DM the member that they were caught, with account-security advice. */
  dmMember: boolean;
  /** Invite link offered in that DM so a hacked-then-recovered member can come back (not used for bans). */
  reinviteUrl?: string;
  /** Forward the caught message to the log channel before it is deleted. */
  forwardMessage: boolean;
  /**
   * Rename the trap channel to a random-looking `🍯・word-word` name every this many hours (0 keeps its name).
   * Only the name changes; the channel topic is never edited.
   */
  renameHours: number;
}

const MAX_DELETE_MINUTES = 7 * 24 * 60;

function flag(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (["true", "1", "yes", "on"].includes(value)) return true;
  if (["false", "0", "no", "off"].includes(value)) return false;
  throw new Error(`${name} must be true or false.`);
}

function loadHoneypotConfig(env: NodeJS.ProcessEnv): HoneypotConfig | undefined {
  const channelId = env.HONEYPOT_CHANNEL_ID?.trim();
  const logChannelId = env.HONEYPOT_LOG_CHANNEL_ID?.trim();
  if (!channelId && !logChannelId) return undefined;
  const guildId = env.GUILD_ID?.trim();
  for (const [name, value] of [["GUILD_ID", guildId], ["HONEYPOT_CHANNEL_ID", channelId], ["HONEYPOT_LOG_CHANNEL_ID", logChannelId]]) {
    if (!value || !/^\d{17,20}$/.test(value)) throw new Error(`${name} must be a valid Discord ID when the honeypot is enabled.`);
  }
  if (channelId === logChannelId) throw new Error("The honeypot and its log channel must be different.");
  let action = env.HONEYPOT_ACTION?.trim().toLowerCase() || "softban";
  if (action === "kick") action = "softban";
  if (action !== "softban" && action !== "ban" && action !== "timeout" && action !== "log") throw new Error("HONEYPOT_ACTION must be softban, ban, timeout, or log.");
  const timeoutMinutes = Number(env.HONEYPOT_TIMEOUT_MINUTES?.trim() || 1440);
  if (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 40320) throw new Error("HONEYPOT_TIMEOUT_MINUTES must be an integer from 1 to 40320.");
  const deleteMessageMinutes = Number(env.HONEYPOT_DELETE_MINUTES?.trim() || 60);
  if (!Number.isInteger(deleteMessageMinutes) || deleteMessageMinutes < 0 || deleteMessageMinutes > MAX_DELETE_MINUTES) throw new Error(`HONEYPOT_DELETE_MINUTES must be an integer from 0 to ${MAX_DELETE_MINUTES}.`);
  const renameHours = Number(env.HONEYPOT_RENAME_HOURS?.trim() || 8);
  if (!Number.isInteger(renameHours) || renameHours < 0 || renameHours > 168) throw new Error("HONEYPOT_RENAME_HOURS must be an integer from 0 to 168 (0 keeps the channel name).");
  const reinviteUrl = env.HONEYPOT_REINVITE_URL?.trim() || undefined;
  if (reinviteUrl && !/^https:\/\/(discord\.gg|(www\.)?discord(app)?\.com\/invite)\/[\w-]+$/i.test(reinviteUrl)) throw new Error("HONEYPOT_REINVITE_URL must be a Discord invite link such as https://discord.gg/abc123.");
  return {
    guildId: guildId!, channelId: channelId!, logChannelId: logChannelId!, action, timeoutMinutes, deleteMessageMinutes,
    timeoutFirst: flag(env, "HONEYPOT_TIMEOUT_FIRST", false),
    dmMember: flag(env, "HONEYPOT_DM", true),
    reinviteUrl,
    forwardMessage: flag(env, "HONEYPOT_FORWARD_MESSAGE", false),
    renameHours,
  };
}

export { loadHoneypotConfig };
export type { HoneypotAction, HoneypotConfig };
