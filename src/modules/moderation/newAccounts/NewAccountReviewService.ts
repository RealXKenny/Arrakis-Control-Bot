import type { Guild, GuildMember, MessageCreateOptions } from "discord.js";

import type { NewAccountReviewConfig } from "../../../infrastructure/config/newAccountReview.js";
import type { NewAccountHold, NewAccountReviewStorage } from "../../../infrastructure/database/moderation/NewAccountReviewRepository.js";
import { buildHeldDm, buildReviewCard, buildReviewClosed, isNewAccount, type ReviewCard, type ReviewOutcome } from "./newAccountCard.js";

const REASON = "New account review";

/** One member as new account review sees it. */
interface ReviewMemberHandle {
  id: string;
  username: string;
  bot: boolean;
  /** Discord's membership screening is still open; such members get the verified role once they accept. */
  pending: boolean;
  /** When the Discord account was created, in milliseconds since the epoch. */
  accountCreatedAt: number;
  kickable: boolean;
  hasRole(roleId: string): boolean;
  addRole(roleId: string, reason: string): Promise<void>;
  removeRole(roleId: string, reason: string): Promise<void>;
  kick(reason: string): Promise<void>;
  /** Sends a DM in the member's language; rejects when their DMs are closed. */
  sendDm(payload: MessageCreateOptions): Promise<void>;
}

/** The parts of a Discord server new account review uses, behind a small interface so the rules can be tested. */
interface ReviewGuildHandle {
  id: string;
  name: string;
  member(id: string): Promise<ReviewMemberHandle | null>;
  /** Posts a review card; returns its message id, or null when the channel can't be used. */
  postCard(channelId: string, payload: ReviewCard): Promise<string | null>;
  editCard(channelId: string, messageId: string, payload: ReviewCard): Promise<void>;
}

interface ReviewLog {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

type ApproveResult = "approved" | "not-held" | "left" | "failed";
type KickResult = "kicked" | "not-held" | "left" | "not-kickable" | "failed";

const key = (guildId: string, userId: string): string => `${guildId}:${userId}`;

/**
 * New account review (#80). A member whose Discord account is younger than the configured minimum age is held when
 * they join: they get the limited role (when one is set) instead of the verified role, a DM explains the wait, and a
 * card with Approve and Kick buttons goes to the staff review channel. Approve removes the limited role and gives the
 * verified role; Kick removes them from the server.
 *
 * Holds are saved in PostgreSQL, so the verified role backfill and the rules-screen listener keep skipping held members
 * after a restart (`isHeld`). The in-memory map is written first, so those listeners skip the member even while the
 * database write is still in flight. Every change for one server runs one at a time (process-local chain): the shard
 * that holds a guild handles all of its joins, leaves and button presses, so two staff pressing Approve and Kick at
 * once see one result and one "already reviewed".
 */
class NewAccountReviewService {
  private readonly holds = new Map<string, NewAccountHold>();
  private readonly chains = new Map<string, Promise<unknown>>();

  public constructor(
    public readonly config: Readonly<NewAccountReviewConfig>,
    private readonly storage: NewAccountReviewStorage,
    private readonly log: ReviewLog,
    private readonly now: () => number = Date.now,
  ) {}

  /** Creates the table and loads every member still waiting, so they stay held from the first event after a restart. */
  public async initialize(): Promise<void> {
    await this.storage.initialize();
    for (const hold of await this.storage.loadAll()) this.holds.set(key(hold.guildId, hold.userId), hold);
    if (this.holds.size) this.log.info(`${this.holds.size} new account${this.holds.size === 1 ? " is" : "s are"} still waiting for review.`);
  }

  /** True while this member waits for review; automatic verification must skip them. */
  public isHeld(guildId: string, userId: string): boolean {
    return this.holds.has(key(guildId, userId));
  }

  /** Members waiting for review in one server, oldest first. */
  public pending(guildId: string): NewAccountHold[] {
    return [...this.holds.values()].filter((hold) => hold.guildId === guildId);
  }

  /**
   * Holds a member who just joined when their account is too new. Returns false (verify as usual) for bots and old
   * enough accounts. A refused role change, DM or card is logged and the member stays held: staff can still find
   * them in the review channel or with the Approve button on a later card, and nobody is let in by an error.
   */
  public holdJoin(guild: ReviewGuildHandle, member: ReviewMemberHandle): Promise<boolean> {
    if (member.bot || !isNewAccount(member.accountCreatedAt, this.now(), this.config.minAgeDays)) return Promise.resolve(false);
    // Marked held before waiting for the chain, so the verified role listener can't slip in between.
    const previous = this.holds.get(key(guild.id, member.id)) ?? null;
    const hold: NewAccountHold = {
      guildId: guild.id, userId: member.id, username: member.username, heldAt: new Date(this.now()), accountCreatedAt: new Date(member.accountCreatedAt),
      reviewChannelId: null, reviewMessageId: null,
    };
    this.holds.set(key(guild.id, member.id), hold);
    return this.serialize(guild.id, async () => {
      // They left and came back while the bot was offline: the old card is closed so its buttons can't act twice.
      if (previous && previous !== hold) await this.closeCard(guild, previous, "left", null);
      const roleId = this.config.holdRoleId;
      if (roleId && !member.hasRole(roleId)) {
        await member.addRole(roleId, `${REASON}: account younger than ${this.config.minAgeDays} days`).catch((error: unknown) => {
          this.log.warn(`Couldn't give ${member.id} the new account role ${roleId}. Check the bot's role position and Manage Roles.`, error);
        });
      }
      await this.storage.save(hold).catch((error: unknown) => this.log.warn(`Couldn't save the new account hold for ${member.id}; it lasts until the bot restarts.`, error));
      if (this.config.dmMember) {
        await member.sendDm(buildHeldDm(guild.name, this.config.minAgeDays)).catch(() => {
          this.log.info(`Couldn't DM ${member.id} about the new account review; their DMs are probably closed.`);
        });
      }
      const messageId = await guild.postCard(this.config.reviewChannelId, buildReviewCard(hold, this.config.minAgeDays)).catch((error: unknown) => {
        this.log.warn(`Couldn't post the new account review card for ${member.id}. Check that the bot can send messages in ${this.config.reviewChannelId}.`, error);
        return null;
      });
      // The hold may have ended while the card was being posted (they left at once); only a live hold keeps the card.
      if (messageId && this.holds.get(key(guild.id, member.id)) === hold) {
        hold.reviewChannelId = this.config.reviewChannelId;
        hold.reviewMessageId = messageId;
        await this.storage.setReviewMessage(guild.id, member.id, this.config.reviewChannelId, messageId).catch((error: unknown) => {
          this.log.warn(`Couldn't save the review card for ${member.id}.`, error);
        });
      }
      this.log.info(`Held ${member.id} for new account review (account ${Math.floor((this.now() - member.accountCreatedAt) / 86_400_000)} days old).`);
      return true;
    });
  }

  /**
   * Lets a held member in: removes the limited role, gives the verified role (unless Discord's rules screen is still
   * open; the member update listener gives it once they accept), then ends the hold and closes the card. The hold
   * ends only after Discord accepted both changes, so a refused change can simply be retried.
   */
  public approve(guild: ReviewGuildHandle, userId: string, staffId: string, verifiedRoleId: string | undefined): Promise<ApproveResult> {
    return this.serialize(guild.id, async () => {
      const hold = this.holds.get(key(guild.id, userId));
      if (!hold) return "not-held";
      const member = await guild.member(userId).catch(() => null);
      if (!member) { await this.end(guild, hold, "left", null); return "left"; }
      try {
        const roleId = this.config.holdRoleId;
        if (roleId && member.hasRole(roleId)) await member.removeRole(roleId, `${REASON}: approved by ${staffId}`);
        if (verifiedRoleId && !member.pending && !member.hasRole(verifiedRoleId)) await member.addRole(verifiedRoleId, `${REASON}: approved by ${staffId}`);
      } catch (error: unknown) {
        this.log.warn(`Couldn't let ${userId} in after new account review. Check the bot's role position and Manage Roles.`, error);
        return "failed";
      }
      await this.end(guild, hold, "approved", staffId);
      return "approved";
    });
  }

  /** Kicks a held member. The hold ends only once Discord accepted the kick. */
  public kick(guild: ReviewGuildHandle, userId: string, staffId: string): Promise<KickResult> {
    return this.serialize(guild.id, async () => {
      const hold = this.holds.get(key(guild.id, userId));
      if (!hold) return "not-held";
      const member = await guild.member(userId).catch(() => null);
      if (!member) { await this.end(guild, hold, "left", null); return "left"; }
      if (!member.kickable) return "not-kickable";
      try {
        await member.kick(`${REASON}: kicked by ${staffId}`);
      } catch (error: unknown) {
        this.log.warn(`Couldn't kick ${userId} after new account review.`, error);
        return "failed";
      }
      await this.end(guild, hold, "kicked", staffId);
      return "kicked";
    });
  }

  /** A held member left (or was removed by someone else): the hold ends and the card says so. */
  public memberLeft(guild: ReviewGuildHandle, userId: string): Promise<void> {
    if (!this.holds.has(key(guild.id, userId))) return Promise.resolve();
    return this.serialize(guild.id, async () => {
      const hold = this.holds.get(key(guild.id, userId));
      if (hold) await this.end(guild, hold, "left", null);
    });
  }

  private async end(guild: ReviewGuildHandle, hold: NewAccountHold, outcome: ReviewOutcome, by: string | null): Promise<void> {
    this.holds.delete(key(hold.guildId, hold.userId));
    await this.storage.remove(hold.guildId, hold.userId).catch((error: unknown) => this.log.warn(`Couldn't remove the saved new account hold for ${hold.userId}.`, error));
    await this.closeCard(guild, hold, outcome, by);
  }

  private async closeCard(guild: ReviewGuildHandle, hold: NewAccountHold, outcome: ReviewOutcome, by: string | null): Promise<void> {
    if (!hold.reviewChannelId || !hold.reviewMessageId) return;
    await guild.editCard(hold.reviewChannelId, hold.reviewMessageId, buildReviewClosed(hold, this.config.minAgeDays, outcome, by, new Date(this.now()))).catch((error: unknown) => {
      this.log.warn(`Couldn't update the new account review card for ${hold.userId}.`, error);
    });
  }

  private serialize<T>(guildId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(guildId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    const settled = next.catch(() => undefined);
    this.chains.set(guildId, settled);
    void settled.then(() => { if (this.chains.get(guildId) === settled) this.chains.delete(guildId); });
    return next;
  }
}

/** Discord's side of one member for new account review. `sendDm` writes in the member's language. */
function discordReviewMember(member: GuildMember, sendDm: (member: GuildMember, payload: MessageCreateOptions) => Promise<void>): ReviewMemberHandle {
  return {
    id: member.id,
    username: member.user.username,
    bot: member.user.bot,
    pending: member.pending,
    accountCreatedAt: member.user.createdTimestamp,
    kickable: member.kickable,
    hasRole: (roleId) => member.roles.cache.has(roleId),
    addRole: async (roleId, reason) => { await member.roles.add(roleId, reason); },
    removeRole: async (roleId, reason) => { await member.roles.remove(roleId, reason); },
    kick: async (reason) => { await member.kick(reason); },
    sendDm: (payload) => sendDm(member, payload),
  };
}

/** Discord's side of new account review for one server. */
function discordReviewGuild(guild: Guild, sendDm: (member: GuildMember, payload: MessageCreateOptions) => Promise<void>): ReviewGuildHandle {
  return {
    id: guild.id,
    name: guild.name,
    member: async (id) => {
      const member = await guild.members.fetch({ user: id, force: true }).catch(() => null);
      return member ? discordReviewMember(member, sendDm) : null;
    },
    postCard: async (channelId, payload) => {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased()) return null;
      return (await channel.send(payload)).id;
    },
    editCard: async (channelId, messageId, payload) => {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased()) return;
      const message = await channel.messages.fetch(messageId).catch(() => null);
      if (message) await message.edit(payload);
    },
  };
}

export { NewAccountReviewService, discordReviewGuild, discordReviewMember, type ApproveResult, type KickResult, type ReviewGuildHandle, type ReviewMemberHandle };
