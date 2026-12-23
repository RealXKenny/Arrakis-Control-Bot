import type { Guild, GuildMember } from "discord.js";
import { allMembers } from "../../../shared/discord/allMembers.js";

const VERIFY_REASON = "Joined the server (automatic verification)";

interface AutoVerifyLogger {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

type GrantResult = "granted" | "skipped" | "failed";

/** The verified member role from `VERIFIED_MEMBER_ROLE_ID`, or undefined when it is not set. */
function readVerifiedRoleId(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.VERIFIED_MEMBER_ROLE_ID?.trim();
  return value && /^\d{17,20}$/.test(value) ? value : undefined;
}

/**
 * Gives a member the verified role. Bots, members who already have it, and members still in Discord's
 * membership screening (`pending`, the server's rules gate) are skipped; the latter get it once they accept.
 */
async function grantVerifiedRole(member: GuildMember, roleId: string, logger: AutoVerifyLogger): Promise<GrantResult> {
  if (member.user.bot || member.pending || member.roles.cache.has(roleId)) return "skipped";
  try {
    await member.roles.add(roleId, VERIFY_REASON);
    return "granted";
  } catch (error: unknown) {
    logger.warn(`Couldn't give ${member.user.tag} (${member.id}) the verified role. Check that the bot has Manage Roles and its role is above the verified role.`, error);
    return "failed";
  }
}

/**
 * Gives the verified role to every member who is missing it, one at a time, so people who joined while the
 * captcha panel was the only way in (or while the bot was offline) are let in too. Stops after the first
 * refused change so a permission problem logs once instead of once per member. `isHeld` skips members raid mode or new account review holds.
 */
async function backfillVerifiedRole(guild: Guild, roleId: string, logger: AutoVerifyLogger, isHeld: (userId: string) => boolean = () => false): Promise<number> {
  if (!guild.roles.cache.has(roleId)) {
    logger.warn(`The verified role ${roleId} doesn't exist in ${guild.name}; members are not verified automatically.`);
    return 0;
  }
  const members = await allMembers(guild);
  let granted = 0;
  for (const member of members.values()) {
    // Members raid mode (#79) or new account review (#80) holds get the role only when staff let them in.
    if (isHeld(member.id)) continue;
    const result = await grantVerifiedRole(member, roleId, logger);
    if (result === "failed") break;
    if (result === "granted") granted += 1;
  }
  if (granted > 0) logger.info(`Gave the verified role to ${granted} member${granted === 1 ? "" : "s"} in ${guild.name} who didn't have it.`);
  return granted;
}

export { backfillVerifiedRole, grantVerifiedRole, readVerifiedRoleId, type AutoVerifyLogger };
