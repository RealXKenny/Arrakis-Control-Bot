import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleKeywordPresetType,
  AutoModerationRuleTriggerType,
  PermissionFlagsBits,
  type AutoModerationActionOptions,
  type AutoModerationRule,
  type AutoModerationTriggerMetadataOptions,
  type Client,
  type Guild,
} from "discord.js";

import { loadAutoModConfig, type AutoModConfig } from "../../../infrastructure/config/automod.js";
import { getConfiguredStaffRoleIds } from "../../../support/access/staffAccess.js";
import { SCAM_LINK_KEYWORDS, SCAM_LINK_PATTERNS } from "./scamLinks.js";

/** Every rule the bot owns starts with this, so it never touches rules staff made by hand. */
const RULE_PREFIX = "Arrakis Control: ";
const REASON = "Arrakis Control AutoMod rules (AUTOMOD_RULES)";
/** Discord's limit on keywords in one rule. */
const MAX_KEYWORDS = 1_000;
/** Discord shows this to the member whose message was blocked (150 characters at most). */
const BLOCK_MESSAGE = "Blocked by this server's AutoMod. If this was a mistake, open a ticket or ask a staff member.";
/** Invite links in any form Discord accepts. AutoMod uses Rust regex syntax. */
const INVITE_PATTERN = String.raw`(?i)(discord\.gg|discord(app)?\.com/invite|dsc\.gg)/[a-z0-9-]+`;
/** Discord allows 100 allow-list entries on a regex rule. */
const MAX_ALLOWED_INVITES = 100;

/** Rule types a server can have only one of; a rule staff already made by hand wins. */
const ONE_PER_SERVER: ReadonlySet<AutoModerationRuleTriggerType> = new Set([
  AutoModerationRuleTriggerType.Spam,
  AutoModerationRuleTriggerType.KeywordPreset,
  AutoModerationRuleTriggerType.MentionSpam,
]);

interface DesiredRule {
  name: string;
  triggerType: AutoModerationRuleTriggerType;
  triggerMetadata: AutoModerationTriggerMetadataOptions;
  actions: AutoModerationActionOptions[];
  exemptRoles: string[];
}

interface AutoModSyncResult {
  created: string[];
  updated: string[];
  unchanged: string[];
  removed: string[];
  /** Rules left out, with the reason. */
  skipped: string[];
}

function actions(alertChannelId: string | null): AutoModerationActionOptions[] {
  const result: AutoModerationActionOptions[] = [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: BLOCK_MESSAGE } }];
  if (alertChannelId) result.push({ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alertChannelId } });
  return result;
}

/** The rules the bot wants in a server, from its settings, staff roles and the server's own invite codes. */
function desiredRules(config: AutoModConfig, exemptRoles: readonly string[], ownInviteCodes: readonly string[]): DesiredRule[] {
  const shared = { actions: actions(config.alertChannelId), exemptRoles: [...exemptRoles].slice(0, 20) };
  const rules: DesiredRule[] = [
    {
      name: `${RULE_PREFIX}Slurs and sexual content`,
      triggerType: AutoModerationRuleTriggerType.KeywordPreset,
      triggerMetadata: { presets: [AutoModerationRuleKeywordPresetType.Slurs, AutoModerationRuleKeywordPresetType.SexualContent], allowList: [] },
      ...shared,
    },
    { name: `${RULE_PREFIX}Suspected spam`, triggerType: AutoModerationRuleTriggerType.Spam, triggerMetadata: {}, ...shared },
    {
      name: `${RULE_PREFIX}Mention spam`,
      triggerType: AutoModerationRuleTriggerType.MentionSpam,
      triggerMetadata: { mentionTotalLimit: config.mentionLimit, mentionRaidProtectionEnabled: true },
      ...shared,
    },
  ];
  if (config.blockInvites) {
    const allowList = [...new Set([...config.inviteAllowList, ...ownInviteCodes])].slice(0, MAX_ALLOWED_INVITES).map((code) => `*${code}*`);
    rules.push({ name: `${RULE_PREFIX}Invites to other servers`, triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { regexPatterns: [INVITE_PATTERN], allowList }, ...shared });
  }
  if (config.blockScamLinks) {
    const keywords = [...new Set([...SCAM_LINK_KEYWORDS, ...config.scamLinkWords])].slice(0, MAX_KEYWORDS);
    rules.push({ name: `${RULE_PREFIX}Known scam links`, triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: keywords, regexPatterns: [...SCAM_LINK_PATTERNS] }, ...shared });
  }
  if (config.blockedWords.length) {
    rules.push({ name: `${RULE_PREFIX}Blocked words`, triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: [...config.blockedWords] }, ...shared });
  }
  return rules;
}

const sorted = (values: readonly (string | number)[] | undefined): (string | number)[] => [...(values ?? [])].sort();

/** What decides whether a rule needs an edit, in one comparable string. */
function signature(rule: {
  enabled: boolean;
  triggerMetadata: AutoModerationTriggerMetadataOptions;
  actions: readonly { type: AutoModerationActionType; metadata?: { channelId?: string | null; channel?: unknown; customMessage?: string | null } }[];
  exemptRoles: readonly string[];
}): string {
  const meta = rule.triggerMetadata;
  return JSON.stringify({
    enabled: rule.enabled,
    keywords: sorted(meta.keywordFilter),
    regex: sorted(meta.regexPatterns),
    presets: sorted(meta.presets),
    allow: sorted(meta.allowList),
    mentions: meta.mentionTotalLimit ?? null,
    raid: meta.mentionRaidProtectionEnabled ?? false,
    actions: rule.actions.map((action) => ({
      type: action.type,
      channel: action.metadata?.channelId ?? (typeof action.metadata?.channel === "string" ? action.metadata.channel : null),
      message: action.metadata?.customMessage || null,
    })).sort((a, b) => a.type - b.type),
    exempt: sorted(rule.exemptRoles),
  });
}

function existingSignature(rule: AutoModerationRule): string {
  return signature({ enabled: rule.enabled, triggerMetadata: rule.triggerMetadata, actions: rule.actions, exemptRoles: [...rule.exemptRoles.keys()] });
}

/** The staff channel the bot's existing rules send Discord's alerts to, or null when they send none. */
function currentAlertChannel(rules: readonly AutoModerationRule[]): string | null {
  for (const rule of rules) {
    const alert = rule.actions.find((action) => action.type === AutoModerationActionType.SendAlertMessage);
    if (alert?.metadata.channelId) return alert.metadata.channelId;
  }
  return null;
}

/** This server's own invite codes and vanity name, so its own links stay allowed. Empty when the bot can't read them. */
async function ownInviteCodes(guild: Guild): Promise<string[]> {
  const codes = guild.vanityURLCode ? [guild.vanityURLCode] : [];
  try {
    const invites = await guild.invites.fetch();
    codes.push(...invites.map((invite) => invite.code));
  } catch {
    // Without the invite list only the vanity name and AUTOMOD_INVITE_ALLOW are allowed.
  }
  return codes;
}

/**
 * Brings the bot's AutoMod rules in one server in line with its settings: creates missing rules, edits changed ones,
 * deletes ones that were switched off, and never touches rules staff made by hand. A server can have only one spam,
 * one preset and one mention spam rule, so when staff already made one of those, the bot leaves that one out.
 * `remove` deletes every rule the bot made. Needs the Manage Server permission.
 */
async function syncAutoModRules(guild: Guild, config: AutoModConfig, botUserId: string, staffRoleIds: readonly string[]): Promise<AutoModSyncResult> {
  const result: AutoModSyncResult = { created: [], updated: [], unchanged: [], removed: [], skipped: [] };
  if (config.mode === "off") return result;
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    result.skipped.push("all rules: the bot needs the Manage Server permission to manage AutoMod rules");
    return result;
  }

  const existing = [...(await guild.autoModerationRules.fetch()).values()];
  const ours = existing.filter((rule) => rule.creatorId === botUserId && rule.name.startsWith(RULE_PREFIX));
  if (config.mode === "remove") {
    for (const rule of ours) {
      await guild.autoModerationRules.delete(rule.id, REASON);
      result.removed.push(rule.name);
    }
    return result;
  }

  const exempt = (config.exemptRoleIds.length ? config.exemptRoleIds : staffRoleIds).filter((id) => guild.roles.cache.has(id));
  // Without AUTOMOD_ALERT_CHANNEL_ID the alert channel staff picked with `/moderation automod` stays, so a restart
  // does not quietly stop the staff alerts.
  const settings = config.alertChannelId ? config : { ...config, alertChannelId: currentAlertChannel(ours) };
  const wanted = desiredRules(settings, exempt, config.blockInvites ? await ownInviteCodes(guild) : []);
  // Dev note: Even the Fremen keep a few rules about what gets said around the sietch.
  for (const rule of wanted) {
    const mine = ours.find((candidate) => candidate.name === rule.name && candidate.triggerType === rule.triggerType);
    if (mine) {
      if (existingSignature(mine) === signature({ ...rule, enabled: true })) {
        result.unchanged.push(rule.name);
        continue;
      }
      await guild.autoModerationRules.edit(mine.id, {
        triggerMetadata: rule.triggerMetadata,
        actions: rule.actions,
        exemptRoles: rule.exemptRoles,
        enabled: true,
        reason: REASON,
      });
      result.updated.push(rule.name);
      continue;
    }
    if (ONE_PER_SERVER.has(rule.triggerType) && existing.some((candidate) => candidate.triggerType === rule.triggerType)) {
      result.skipped.push(`${rule.name}: the server already has its own rule of this kind`);
      continue;
    }
    await guild.autoModerationRules.create({
      name: rule.name,
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: rule.triggerType,
      triggerMetadata: rule.triggerMetadata,
      actions: rule.actions,
      exemptRoles: rule.exemptRoles,
      enabled: true,
      reason: REASON,
    });
    result.created.push(rule.name);
  }
  for (const rule of ours) {
    if (wanted.some((candidate) => candidate.name === rule.name)) continue;
    await guild.autoModerationRules.delete(rule.id, REASON);
    result.removed.push(rule.name);
  }
  return result;
}

interface AutoModLog {
  info(message: string): void;
  warn(message: string): void;
}

/** Startup step: syncs the bot's AutoMod rules in every allowed server this shard holds, and logs what changed. */
async function applyAutoModRules(client: Client, log: AutoModLog, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const config = loadAutoModConfig(env);
  if (config.mode === "off" || !client.user) return;
  const allowed = client.allowedGuildIds ?? [];
  for (const guild of client.guilds.cache.values()) {
    if (allowed.length && !allowed.includes(guild.id)) continue;
    try {
      const result = await syncAutoModRules(guild, config, client.user.id, getConfiguredStaffRoleIds());
      const total = result.created.length + result.updated.length + result.unchanged.length;
      if (config.mode === "remove") log.info(`Removed ${result.removed.length} AutoMod rule(s) the bot made in ${guild.name}.`);
      else log.info(`AutoMod rules in ${guild.name}: ${total} active (${result.created.length} created, ${result.updated.length} updated, ${result.removed.length} removed).`);
      for (const reason of result.skipped) log.warn(`AutoMod rule left out in ${guild.name}: ${reason}.`);
    } catch (error: unknown) {
      log.warn(`Could not update the AutoMod rules in ${guild.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** The bot's own rules in a server right now, for `/moderation automod status`. */
async function listAutoModRules(guild: Guild, botUserId: string): Promise<{ name: string; enabled: boolean; alertChannelId: string | null }[]> {
  const existing = [...(await guild.autoModerationRules.fetch()).values()];
  return existing
    .filter((rule) => rule.creatorId === botUserId && rule.name.startsWith(RULE_PREFIX))
    .map((rule) => ({ name: rule.name, enabled: rule.enabled, alertChannelId: currentAlertChannel([rule]) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export { applyAutoModRules, BLOCK_MESSAGE, INVITE_PATTERN, RULE_PREFIX, desiredRules, listAutoModRules, syncAutoModRules, type AutoModSyncResult };
