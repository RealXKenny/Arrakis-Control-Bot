import type { LinkRule, LinkRuleStorage } from "../../../infrastructure/database/moderation/LinkRuleRepository.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { blockedHosts } from "./linkPolicy.js";

/** A member is told at most once per channel in this window, so a burst of links gets one notice. */
const NOTICE_COOLDOWN_MS = 30_000;
/** Notices delete themselves after this long; the staff log keeps the record. */
const NOTICE_LIFETIME_MS = 15_000;
const LOG_EXCERPT = 300;

/** The parts of a Discord message the check needs; built from a real message by the listener. */
interface LinkMessage {
  guildId: string;
  channelId: string;
  /** The parent channel for a message in a thread, so a channel's rule covers its threads. */
  parentId: string | null;
  authorId: string;
  content: string;
  /** Staff, members with Manage Messages and the exempt roles may post any link. */
  exempt: boolean;
  remove(): Promise<void>;
  /** Posts a short notice in the channel that deletes itself after `lifetimeMs`. */
  notify(content: string, lifetimeMs: number): Promise<void>;
}

interface AllowedLinksDeps {
  /** The member's language for the notice. */
  language(userId: string): Promise<BotLanguage>;
  /** Writes the staff log entry for a removed message. */
  log(title: string, lines: string[]): Promise<void>;
}

interface AllowedLinksLog { warn(message: string, error?: unknown): void }

/** Makes user text safe inside a log line: no mentions, no Markdown, no line breaks. */
function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const cut = flat.length > LOG_EXCERPT ? `${flat.slice(0, LOG_EXCERPT - 1)}…` : flat;
  return cut.replace(/[\\*_`~|>]/g, "\\$&").replace(/@/g, "@\u200b");
}

/**
 * Allowed links per channel (#108). Staff set a list of websites for a channel with `/moderation allowed-links`;
 * a message (or an edit) in that channel or its threads with a link to any other site is removed, the member gets a
 * short notice that deletes itself, and the removal is written to the staff log with the original text. Channels
 * without a rule are not checked. Rules are cached in memory and reloaded from PostgreSQL on every change made here.
 */
class AllowedLinksService {
  private rules = new Map<string, LinkRule>();
  private readonly noticed = new Map<string, number>();

  public constructor(
    private readonly storage: LinkRuleStorage,
    private readonly deps: AllowedLinksDeps,
    private readonly log: AllowedLinksLog,
    private readonly now: () => number = Date.now,
  ) {}

  public async initialize(): Promise<void> {
    await this.storage.initialize();
    await this.reload();
  }

  public async reload(): Promise<void> {
    this.rules = new Map((await this.storage.all()).map((rule) => [rule.channelId, rule]));
  }

  /** The guild's rules, for the staff list. */
  public list(guildId: string): LinkRule[] {
    return [...this.rules.values()].filter((rule) => rule.guildId === guildId).sort((a, b) => a.channelId.localeCompare(b.channelId));
  }

  /** The rule a channel (or its parent, for a thread) is under, or undefined. */
  public ruleFor(channelId: string, parentId: string | null = null): LinkRule | undefined {
    return this.rules.get(channelId) ?? (parentId ? this.rules.get(parentId) : undefined);
  }

  public async set(rule: LinkRule): Promise<void> {
    await this.storage.set(rule);
    await this.reload();
  }

  public async clear(guildId: string, channelId: string): Promise<boolean> {
    const removed = await this.storage.clear(guildId, channelId);
    await this.reload();
    return removed;
  }

  /**
   * Checks one message. Resolves the hosts that were blocked (empty when the message was left alone). Never throws:
   * a failure to remove is logged, and the member's message stays.
   */
  public async handle(message: LinkMessage): Promise<string[]> {
    const rule = this.ruleFor(message.channelId, message.parentId);
    if (!rule || rule.guildId !== message.guildId || message.exempt) return [];
    const blocked = blockedHosts(message.content, rule.domains);
    if (!blocked.length) return [];
    try {
      await message.remove();
    } catch (error: unknown) {
      this.log.warn(`Unable to remove a message with a blocked link in ${message.channelId}; check the bot's Manage Messages permission there.`, error);
      return [];
    }
    await this.deps.log("Link removed", [
      `**Member:** <@${message.authorId}> (${message.authorId})`,
      `**Channel:** <#${message.channelId}>`,
      `**Blocked:** ${blocked.join(", ")}`,
      `**Allowed here:** ${rule.domains.length ? rule.domains.join(", ") : "no links"}`,
      `**Message:** ${excerpt(message.content) || "(empty)"}`,
    ]).catch((error: unknown) => this.log.warn("Unable to write the removed link to the staff log.", error));
    await this.tell(message, rule, blocked);
    return blocked;
  }

  private async tell(message: LinkMessage, rule: LinkRule, blocked: readonly string[]): Promise<void> {
    const key = `${message.channelId}:${message.authorId}`;
    const now = this.now();
    if ((this.noticed.get(key) ?? 0) > now - NOTICE_COOLDOWN_MS) return;
    this.noticed.set(key, now);
    if (this.noticed.size > 5_000) for (const [entry, at] of this.noticed) if (at <= now - NOTICE_COOLDOWN_MS) this.noticed.delete(entry);
    try {
      const language = await this.deps.language(message.authorId);
      const reason = translate(language, "Your message was removed because it links to a site that isn't allowed in this channel:");
      const allowed = rule.domains.length
        ? `${translate(language, "Allowed here:")} ${rule.domains.join(", ")}`
        : translate(language, "Only Discord links are allowed here.");
      await message.notify(`<@${message.authorId}> ${reason} ${blocked.join(", ")}\n-# ${allowed}`, NOTICE_LIFETIME_MS);
    } catch (error: unknown) {
      this.log.warn(`Unable to tell a member why their link was removed in ${message.channelId}.`, error);
    }
  }
}

export { AllowedLinksService, NOTICE_COOLDOWN_MS, NOTICE_LIFETIME_MS, type AllowedLinksDeps, type LinkMessage };
