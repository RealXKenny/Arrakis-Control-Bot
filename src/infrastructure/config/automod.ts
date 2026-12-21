/**
 * Discord AutoMod rules the bot creates and keeps up to date in its server (`AUTOMOD_RULES`, off by default).
 * Discord's AutoMod does the filtering itself, before a message is posted; the bot only writes the rules.
 */
type AutoModMode = "off" | "on" | "remove";

interface AutoModConfig {
  /** on: create and update the bot's rules at startup; remove: delete the bot's rules; off: leave them as they are. */
  mode: AutoModMode;
  /** Channel that gets Discord's AutoMod alert for every blocked message. */
  alertChannelId: string | null;
  /** Extra words or phrases to block (Discord keyword syntax, `*` as wildcard). Empty adds no word rule. */
  blockedWords: readonly string[];
  /** Block invite links to other Discord servers. Links to this server stay allowed. */
  blockInvites: boolean;
  /** Invite codes (or vanity names) that may always be posted, beyond this server's own invites. */
  inviteAllowList: readonly string[];
  /** Most unique role and user mentions in one message before it is blocked. */
  mentionLimit: number;
  /** Roles the rules ignore. Empty means the configured staff roles. */
  exemptRoleIds: readonly string[];
  /** Block links that imitate Discord or Steam (fake Nitro gifts, look-alike login pages). On by default. */
  blockScamLinks: boolean;
  /** Extra scam link words or domains for that rule (Discord keyword syntax, `*` as wildcard). */
  scamLinkWords: readonly string[];
}

const SNOWFLAKE = /^\d{17,20}$/;
/** Discord's limits for one keyword rule: 1,000 keywords of up to 60 characters. */
const MAX_WORDS = 1_000;
const MAX_WORD_LENGTH = 60;
/** Discord allows at most 20 exempt roles per rule. */
const MAX_EXEMPT_ROLES = 20;
/** Room left in the scam link rule after the built-in list (see `SCAM_LINK_KEYWORDS`). */
const MAX_EXTRA_SCAM_WORDS = 900;

const clean = (value: string | undefined): string => value?.trim() ?? "";
const list = (value: string | undefined): string[] => [...new Set(clean(value).split(",").map((entry) => entry.trim()).filter(Boolean))];

function flag(name: string, value: string | undefined, fallback: boolean): boolean {
  const text = clean(value).toLowerCase();
  if (!text) return fallback;
  if (["true", "1", "yes", "on"].includes(text)) return true;
  if (["false", "0", "no", "off"].includes(text)) return false;
  throw new Error(`${name} must be on or off.`);
}

function loadAutoModConfig(env: NodeJS.ProcessEnv = process.env): AutoModConfig {
  const modeText = clean(env.AUTOMOD_RULES).toLowerCase();
  let mode: AutoModMode = "off";
  if (["true", "1", "yes", "on"].includes(modeText)) mode = "on";
  else if (modeText === "remove") mode = "remove";
  else if (modeText && !["false", "0", "no", "off"].includes(modeText)) throw new Error("AUTOMOD_RULES must be on, off or remove.");

  const alertChannelId = clean(env.AUTOMOD_ALERT_CHANNEL_ID) || null;
  if (alertChannelId && !SNOWFLAKE.test(alertChannelId)) throw new Error("AUTOMOD_ALERT_CHANNEL_ID must be a valid Discord channel ID.");

  const blockedWords = list(env.AUTOMOD_BLOCKED_WORDS);
  if (blockedWords.length > MAX_WORDS) throw new Error(`AUTOMOD_BLOCKED_WORDS can list at most ${MAX_WORDS} words.`);
  const longWord = blockedWords.find((word) => word.length > MAX_WORD_LENGTH);
  if (longWord) throw new Error(`AUTOMOD_BLOCKED_WORDS entries must be at most ${MAX_WORD_LENGTH} characters: ${longWord.slice(0, 20)}…`);

  const inviteAllowList = list(env.AUTOMOD_INVITE_ALLOW).map((entry) => entry.replace(/^https?:\/\//i, "").replace(/^(discord\.gg|discord(app)?\.com\/invite)\//i, ""));
  const badInvite = inviteAllowList.find((code) => !/^[A-Za-z0-9-]{2,32}$/.test(code));
  if (badInvite) throw new Error(`AUTOMOD_INVITE_ALLOW has an invalid invite code: ${badInvite.slice(0, 30)}`);

  const mentionText = clean(env.AUTOMOD_MENTION_LIMIT);
  const mentionLimit = mentionText ? Number(mentionText) : 6;
  if (!Number.isInteger(mentionLimit) || mentionLimit < 1 || mentionLimit > 50) throw new Error("AUTOMOD_MENTION_LIMIT must be a whole number from 1 to 50.");

  const exemptRoleIds = list(env.AUTOMOD_EXEMPT_ROLE_IDS);
  const badRole = exemptRoleIds.find((id) => !SNOWFLAKE.test(id));
  if (badRole) throw new Error(`AUTOMOD_EXEMPT_ROLE_IDS has an invalid role ID: ${badRole.slice(0, 30)}`);
  if (exemptRoleIds.length > MAX_EXEMPT_ROLES) throw new Error(`AUTOMOD_EXEMPT_ROLE_IDS can list at most ${MAX_EXEMPT_ROLES} roles.`);

  const scamLinkWords = list(env.AUTOMOD_SCAM_LINK_WORDS);
  // The built-in scam list shares the rule's 1,000-keyword budget, so the extra list keeps room for it.
  if (scamLinkWords.length > MAX_EXTRA_SCAM_WORDS) throw new Error(`AUTOMOD_SCAM_LINK_WORDS can list at most ${MAX_EXTRA_SCAM_WORDS} entries.`);
  const longScam = scamLinkWords.find((word) => word.length > MAX_WORD_LENGTH);
  if (longScam) throw new Error(`AUTOMOD_SCAM_LINK_WORDS entries must be at most ${MAX_WORD_LENGTH} characters: ${longScam.slice(0, 20)}…`);

  return Object.freeze({
    mode,
    alertChannelId,
    blockedWords: Object.freeze(blockedWords),
    blockInvites: flag("AUTOMOD_BLOCK_INVITES", env.AUTOMOD_BLOCK_INVITES, true),
    inviteAllowList: Object.freeze(inviteAllowList),
    mentionLimit,
    exemptRoleIds: Object.freeze(exemptRoleIds),
    blockScamLinks: flag("AUTOMOD_SCAM_LINKS", env.AUTOMOD_SCAM_LINKS, true),
    scamLinkWords: Object.freeze(scamLinkWords),
  });
}

export { loadAutoModConfig, type AutoModConfig, type AutoModMode };
