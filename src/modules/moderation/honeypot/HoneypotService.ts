import { PermissionFlagsBits, SnowflakeUtil, type Client, type GuildMember, type Message, type MessageCreateOptions } from "discord.js";
import type { HoneypotConfig } from "../../../infrastructure/config/honeypot.js";
import { createLogger } from "../../../client/logger.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { InMemoryHoneypotStorage, type HoneypotStorage, type HoneypotOutcome, type HoneypotStats } from "../../../infrastructure/database/honeypot/HoneypotRepository.js";
import { honeypotDm, honeypotLog, type LogKind } from "./honeypotCopy.js";
import { scheduleHoneypotPanelRefresh } from "./honeypotPanel.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";

const logger = createLogger("HONEYPOT");
const MODERATION_PERMISSIONS = [PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild, PermissionFlagsBits.BanMembers, PermissionFlagsBits.KickMembers, PermissionFlagsBits.ModerateMembers];
/** The DM has to go out before the member is removed (no shared server, no DM), but never holds up the action for long. */
const DM_DEADLINE_MS = 2_000;
const TIMEOUT_FIRST_MS = 60 * 60_000;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class HoneypotService {
  private readonly activeMembers = new Set<string>();
  private readonly seenMessages = new Set<string>();

  public constructor(private readonly client: Client, public readonly config: Readonly<HoneypotConfig>, private readonly storage: HoneypotStorage = new InMemoryHoneypotStorage()) {}

  public initialize(): Promise<void> { return this.storage.initialize(); }
  public get persistentStats(): boolean { return this.storage.persistent; }
  public stats(): Promise<HoneypotStats> { return this.storage.stats(this.config.guildId, this.config.channelId); }

  public isHoneypot(message: Message): boolean {
    return message.guildId === this.config.guildId && message.channelId === this.config.channelId;
  }

  /**
   * Who set off the trap: the author of an ordinary message, or the member who ran another bot's slash command here
   * (spam accounts use those too). Bots' own posts, webhooks and system messages are ignored.
   */
  private triggeringUser(message: Message): { id: string; viaCommand: boolean } | null {
    if (message.system) return null;
    const invoker = message.interactionMetadata?.user;
    if (invoker && message.author.id !== this.client.user?.id) return invoker.bot ? null : { id: invoker.id, viaCommand: true };
    if (message.author.bot || message.webhookId) return null;
    return { id: message.author.id, viaCommand: false };
  }

  public async handleMessage(message: Message): Promise<void> {
    if (!this.isHoneypot(message) || !message.guild) return;
    const trigger = this.triggeringUser(message);
    if (!trigger) return;
    if (this.seenMessages.has(message.id) || this.activeMembers.has(trigger.id)) return;
    this.seenMessages.add(message.id);
    if (this.seenMessages.size > 1000) this.seenMessages.delete(this.seenMessages.values().next().value!);
    this.activeMembers.add(trigger.id);
    try {
      await this.catchMember(message as Message<true>, trigger.id, trigger.viaCommand);
    } finally {
      this.activeMembers.delete(trigger.id);
    }
  }

  private async catchMember(message: Message<true>, userId: string, viaCommand: boolean): Promise<void> {
    const guild = message.guild;
    const notes: string[] = [];
    const createdAt = SnowflakeUtil.timestampFrom(userId);
    // Fetch current roles before acting; a stale cache is no place for a gom jabbar.
    const member = await guild.members.fetch({ user: userId, force: true }).catch(() => null);
    if (!member) {
      await this.log({ kind: "unresolved" }, { userId, channelId: message.channelId, createdAt, notes });
      return;
    }
    const details = { userId, channelId: message.channelId, createdAt, joinedAt: member.joinedTimestamp, notes };
    const isStaff = Boolean(hasStaffRole(member));
    const exempt = member.id === guild.ownerId ? "owner" : isStaff || member.permissions.any(MODERATION_PERMISSIONS) ? "staff" : null;
    if (exempt) {
      // Dev note: staff who test the trap get the member's DM as a preview, and the trap gets a polite "nice try".
      if (this.config.dmMember) await this.sendDm(member, message, true, notes);
      await this.log({ kind: "exempt", who: exempt }, details);
      return;
    }

    if (this.config.forwardMessage && !viaCommand) {
      try {
        const logChannel = await this.logChannel();
        await message.forward(logChannel);
      } catch (error: unknown) {
        logger.warn(`Unable to forward the honeypot message: ${describe(error)}`);
        notes.push("Could not forward their message here; I need Read Message History in the trap channel.");
      }
    }
    if (this.config.dmMember) await this.sendDm(member, message, false, notes);
    if (this.config.timeoutFirst && (this.config.action === "ban" || this.config.action === "softban")) await this.timeoutFirst(member, notes);

    const reason = `Honeypot triggered in channel ${message.channelId}; message ${message.id}`;
    const { outcome, kind } = await this.sanction(member, reason);
    // A ban or kick with a delete window already removes their messages, this one included.
    const purged = (outcome === "ban" || outcome === "softban") && this.config.deleteMessageMinutes > 0 && !viaCommand;
    if (!purged) {
      try { await message.delete(); }
      catch (error: unknown) {
        logger.warn(`Unable to delete the honeypot message: ${describe(error)}`);
        notes.push("Could not delete the message; check my Manage Messages permission in the trap channel.");
      }
    }

    try {
      await this.storage.record({ messageId: message.id, guildId: this.config.guildId, channelId: message.channelId, userId: member.id, outcome });
    } catch (error: unknown) {
      logger.error("Unable to record honeypot statistics.", error);
      notes.push("Statistics recording failed; this catch may be missing from the totals.");
    }
    logger.warn(`Honeypot caught user ${member.id} in channel ${message.channelId} (message ${message.id}): action=${this.config.action}, outcome=${kind.kind === "done" ? outcome : kind.kind}.`);
    await this.log(kind, details);
    if (outcome !== "failed") scheduleHoneypotPanelRefresh(this.client);
  }

  private async sanction(member: GuildMember, reason: string): Promise<{ outcome: HoneypotOutcome; kind: LogKind }> {
    const deleteMessageSeconds = this.config.deleteMessageMinutes * 60;
    try {
      switch (this.config.action) {
        case "ban":
        case "softban": {
          if (!member.bannable) return { outcome: "failed", kind: { kind: "failed", permission: "Ban Members" } };
          await member.ban({ reason: `${reason} (${this.config.action})`, deleteMessageSeconds });
          if (this.config.action === "ban") return { outcome: "ban", kind: { kind: "done" } };
          // A softban is a kick that also lets Discord delete their recent messages: ban, then lift it straight away.
          try {
            await member.guild.bans.remove(member.id, `${reason} (softban: lifting the ban)`);
          } catch (error: unknown) {
            if ((error as { code?: unknown } | null)?.code !== 10026) {
              logger.error("Honeypot softban could not lift its ban.", error);
              return { outcome: "ban", kind: { kind: "still-banned" } };
            }
          }
          return { outcome: "softban", kind: { kind: "done" } };
        }
        case "timeout": {
          if (!member.moderatable) return { outcome: "failed", kind: { kind: "failed", permission: "Timeout Members" } };
          const durationMs = this.config.timeoutMinutes * 60_000;
          if ((member.communicationDisabledUntilTimestamp ?? 0) < Date.now() + durationMs) await member.timeout(durationMs, reason);
          return { outcome: "timeout", kind: { kind: "done" } };
        }
        case "log":
          return { outcome: "log", kind: { kind: "done" } };
      }
    } catch (error: unknown) {
      logger.error("Honeypot moderation action failed.", error);
      return { outcome: "failed", kind: { kind: "failed", permission: this.config.action === "timeout" ? "Timeout Members" : "Ban Members" } };
    }
  }

  private async timeoutFirst(member: GuildMember, notes: string[]): Promise<void> {
    if (!member.moderatable) {
      notes.push("Could not time them out first; I need Timeout Members and a role above theirs.");
      return;
    }
    try {
      if ((member.communicationDisabledUntilTimestamp ?? 0) < Date.now() + TIMEOUT_FIRST_MS) await member.timeout(TIMEOUT_FIRST_MS, "Honeypot triggered: one-hour timeout that stays if they rejoin");
    } catch (error: unknown) {
      logger.warn(`Unable to time out the honeypot member first: ${describe(error)}`);
      notes.push("Could not time them out first; I need Timeout Members and a role above theirs.");
    }
  }

  private async sendDm(member: GuildMember, message: Message<true>, preview: boolean, notes: string[]): Promise<void> {
    const payload = honeypotDm(this.config, { guildName: message.guild.name, messageUrl: message.url, preview });
    try {
      await withDeadline(sendMemberDm(this.client, member, payload), DM_DEADLINE_MS);
    } catch (error: unknown) {
      logger.debug(`Honeypot DM was not delivered: ${describe(error)}`);
      if (!preview) notes.push("Could not DM them (DMs closed or too slow).");
    }
  }

  private async logChannel() {
    const channel = await this.client.channels.fetch(this.config.logChannelId);
    if (!channel || !("guildId" in channel) || channel.guildId !== this.config.guildId || !channel.isSendable()) throw new Error("Honeypot log channel must be sendable and belong to the configured guild.");
    return channel;
  }

  private async log(kind: LogKind, details: Parameters<typeof honeypotLog>[2]): Promise<void> {
    const payload: MessageCreateOptions = honeypotLog(this.config, kind, details);
    try {
      const channel = await this.logChannel();
      await channel.send(payload);
    } catch (error: unknown) {
      logger.error(`Unable to send a honeypot log entry for user ${details.userId} (${kind.kind}).`, error);
    }
  }
}

export { HoneypotService };
