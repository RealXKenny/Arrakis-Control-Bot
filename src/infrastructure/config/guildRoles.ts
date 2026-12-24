/**
 * Guild roles (#70): a Discord role for each in-game guild, given to members whose linked character is in it
 * (`GUILD_ROLES`, off by default). See `modules/community/guild-roles/`.
 */
export type GuildRolesMode = "off" | "on" | "remove";

export interface GuildRolesConfig {
  /** on: keep guild roles in step; remove: delete every role the feature made, then stop; off: never run. */
  mode: GuildRolesMode;
  /** Smallest in-game guild (by member count) that gets a role. Staff can change it with `/roles guilds`. */
  minMembers: number;
  /** Minutes between passes; the roadmap promise is a role change within 10 minutes of a guild change. */
  refreshMinutes: number;
  /** Emoji in front of each guild role's name (`🛡️・Sand Walkers`); null names roles after the guild alone. */
  emoji: string | null;
  /** The same for role names alone: empty (the setting unset) gives `・Sand Walkers`. Left out: `emoji`. */
  roleEmoji?: string | null;
  /**
   * Name of the divider role the bot creates above the guild roles (`───・🛡️ GUILDS・───`), matching the server's
   * other section dividers; null for no divider (the guild roles are then sorted where they already are).
   */
  dividerName: string | null;
}

export const DEFAULT_GUILD_ROLE_EMOJI = "🛡️";
export const DEFAULT_GUILD_ROLE_DIVIDER = "───・🛡️ GUILDS・───";
const NONE = ["none", "off"];

/**
 * A name setting: empty means the default, `none` or `off` means nothing. Kept to one line and Discord's 100
 * characters, counted by code point so an emoji is never cut in half.
 */
export function nameSetting(name: string, value: string | undefined, fallback: string, max = 100): string | null {
  const text = clean(value).replace(/\s+/g, " ");
  if (!text) return fallback;
  if (NONE.includes(text.toLowerCase())) return null;
  if ([...text].length > max) throw new Error(`${name} must be at most ${max} characters.`);
  return text;
}

const clean = (value: string | undefined): string => value?.trim() ?? "";

function wholeNumber(name: string, value: string | undefined, fallback: number, min: number, max: number): number {
  const text = clean(value);
  if (!text) return fallback;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return parsed;
}

export const GUILD_ROLES_MIN_MEMBERS_LIMIT = 200;

export function loadGuildRolesConfig(env: NodeJS.ProcessEnv = process.env): GuildRolesConfig {
  const modeText = clean(env.GUILD_ROLES).toLowerCase();
  let mode: GuildRolesMode = "off";
  if (["true", "1", "yes", "on"].includes(modeText)) mode = "on";
  else if (modeText === "remove") mode = "remove";
  else if (modeText && !["false", "0", "no", "off"].includes(modeText)) throw new Error("GUILD_ROLES must be on, off or remove.");
  return {
    mode,
    minMembers: wholeNumber("GUILD_ROLES_MIN_MEMBERS", env.GUILD_ROLES_MIN_MEMBERS, 3, 1, GUILD_ROLES_MIN_MEMBERS_LIMIT),
    // Five by default: a guild change reaches Discord within one pass plus the link cache, inside 10 minutes.
    refreshMinutes: wholeNumber("GUILD_ROLES_REFRESH_MINUTES", env.GUILD_ROLES_REFRESH_MINUTES, 5, 2, 10),
    // A short limit: the emoji and separator come out of the guild name's 100 characters.
    emoji: nameSetting("GUILD_ROLES_EMOJI", env.GUILD_ROLES_EMOJI, DEFAULT_GUILD_ROLE_EMOJI, 10),
    // Unset: roles are `・Name`, since a role icon does the emoji's job; guild chat channels keep the default emoji.
    roleEmoji: clean(env.GUILD_ROLES_EMOJI) ? nameSetting("GUILD_ROLES_EMOJI", env.GUILD_ROLES_EMOJI, DEFAULT_GUILD_ROLE_EMOJI, 10) : "",
    dividerName: nameSetting("GUILD_ROLES_DIVIDER", env.GUILD_ROLES_DIVIDER, DEFAULT_GUILD_ROLE_DIVIDER),
  };
}
