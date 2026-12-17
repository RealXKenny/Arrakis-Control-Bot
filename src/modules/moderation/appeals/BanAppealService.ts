import type { MessageCreateOptions } from "discord.js";

import type { BanAppealConfig } from "../../../infrastructure/config/banAppeals.js";
import type { AppealableBan, BanAppeal, BanAppealStorage } from "../../../infrastructure/database/moderation/BanAppealRepository.js";
import { buildAppealCard, buildAppealClosed, buildDecisionDm, type AppealCard, type AppealContext, type ReviewDecision } from "./banAppealCard.js";

const DAY_MS = 86_400_000;

/**
 * What the service needs from Discord for one server. Kept small so the rules can be tested without Discord; the
 * real one is `discordAppealGuild` in `banAppealActions.ts`.
 */
interface AppealGuild {
  id: string;
  name: string;
  /** True when the member is banned right now. Throws when Discord can't say. */
  isBanned(userId: string): Promise<boolean>;
  /** Lifts the ban. Throws when Discord refuses; a ban that is already gone is not an error. */
  unban(userId: string, reason: string): Promise<void>;
  /** Posts the card in the appeal channel with a discussion thread, and returns its message id. */
  postCard(card: AppealCard, threadName: string): Promise<string>;
  editCard(messageId: string, card: AppealCard): Promise<void>;
  username(userId: string): Promise<string>;
  /** DMs the member. Throws when the DM can't be sent (closed DMs, no shared server). */
  dm(userId: string, payload: MessageCreateOptions): Promise<void>;
}

type WarningReader = (guildId: string, userId: string) => Promise<AppealContext["warnings"]>;

type AppealCheck =
  | { kind: "ok"; ban: AppealableBan }
  /** No ban made with `/moderation ban` is on record, or the member is not banned any more. */
  | { kind: "not-banned" }
  | { kind: "pending" }
  | { kind: "cooldown"; until: Date }
  /** A declined appeal is final (`BAN_APPEAL_COOLDOWN_DAYS=0`) or this ban's appeal was already accepted. */
  | { kind: "final" };

type SubmitResult = Exclude<AppealCheck, { kind: "ok" }> | { kind: "sent"; appeal: BanAppeal } | { kind: "failed" };

type DecisionResult = "accepted" | "declined" | "already-decided" | "missing" | "unban-failed";

interface AppealLog {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

/**
 * Ban appeals (#54). A ban made with `/moderation ban` is recorded so its member can appeal it from the DM they got
 * before the ban. Rules:
 * - One appeal waits at a time per member (the database's partial unique index, so two presses never post twice).
 * - A declined member may appeal the same ban again after `cooldownDays`; with 0 the decision is final.
 * - A new ban starts with a clean slate (appeals belong to the ban they were made for).
 * - Accept unbans: the decision is saved first so two staff members can't both act, and put back to pending when
 *   Discord refuses the unban, so staff can try again.
 */
class BanAppealService {
  public constructor(
    public readonly config: BanAppealConfig,
    private readonly storage: BanAppealStorage,
    private readonly warnings: WarningReader,
    private readonly log: AppealLog,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  /** Records a ban made with `/moderation ban`, before Discord is asked, so the DM's Appeal button works. */
  public recordBan(guildId: string, userId: string, reason: string, bannedBy: string): Promise<AppealableBan> {
    return this.storage.recordBan({ guildId, userId, reason, bannedBy });
  }

  /** Whether the member may appeal now, and the ban they would appeal. */
  public async check(guild: Pick<AppealGuild, "id" | "isBanned">, userId: string): Promise<AppealCheck> {
    const ban = await this.storage.ban(guild.id, userId);
    if (!ban || !(await guild.isBanned(userId))) return { kind: "not-banned" };
    const [latest] = await this.storage.appeals(guild.id, userId, ban.bannedAt);
    if (!latest) return { kind: "ok", ban };
    if (latest.status === "pending") return { kind: "pending" };
    // Accepted but banned again under the same ban record can only mean the unban was undone by hand: staff decided.
    if (latest.status === "accepted" || this.config.cooldownDays === 0) return { kind: "final" };
    const until = new Date((latest.decidedAt ?? latest.createdAt).getTime() + this.config.cooldownDays * DAY_MS);
    return until.getTime() > this.now() ? { kind: "cooldown", until } : { kind: "ok", ban };
  }

  /** Saves the appeal and posts it for staff. A card that can't be posted removes the appeal again. */
  public async submit(guild: AppealGuild, userId: string, answer: string): Promise<SubmitResult> {
    const check = await this.check(guild, userId);
    if (check.kind !== "ok") return check;
    const appeal = await this.storage.create({ guildId: guild.id, userId, bannedAt: check.ban.bannedAt, answer });
    if (!appeal) return { kind: "pending" };
    try {
      const context = await this.context(guild, appeal, check.ban);
      const messageId = await guild.postCard(buildAppealCard(appeal, context), `Appeal #${appeal.id}: ${context.username}`.slice(0, 100));
      await this.storage.setMessage(appeal.id, messageId);
      this.log.info(`Ban appeal #${appeal.id} from ${userId} posted for staff.`);
      return { kind: "sent", appeal: { ...appeal, messageId } };
    } catch (error: unknown) {
      this.log.warn(`Unable to post ban appeal #${appeal.id}; it was removed so the member can try again.`, error);
      await this.storage.discard(appeal.id).catch((discardError: unknown) => this.log.warn(`Unable to remove unposted ban appeal #${appeal.id}.`, discardError));
      return { kind: "failed" };
    }
  }

  /** Accepts (unbans) or declines one appeal, updates its card and DMs the member. */
  public async decide(guild: AppealGuild, appealId: number, decision: ReviewDecision, staffId: string): Promise<DecisionResult> {
    const existing = await this.storage.get(appealId);
    if (!existing || existing.guildId !== guild.id) return "missing";
    const decided = await this.storage.decide(appealId, decision === "accept" ? "accepted" : "declined", staffId);
    if (!decided) return "already-decided";
    if (decision === "accept") {
      try {
        await guild.unban(decided.userId, `Ban appeal #${appealId} accepted by ${staffId}`);
      } catch (error: unknown) {
        this.log.warn(`Unable to unban ${decided.userId} for ban appeal #${appealId}; it is pending again.`, error);
        await this.storage.reopen(appealId);
        return "unban-failed";
      }
    }
    const ban = await this.storage.ban(guild.id, decided.userId);
    if (decided.messageId && ban) {
      const context = await this.context(guild, decided, ban);
      await guild.editCard(decided.messageId, buildAppealClosed(decided, context)).catch((error: unknown) => this.log.warn(`Unable to update the card of ban appeal #${appealId}.`, error));
    }
    const nextAppealAt = decision === "accept" || this.config.cooldownDays === 0 ? null : new Date((decided.decidedAt ?? new Date(this.now())).getTime() + this.config.cooldownDays * DAY_MS);
    await guild.dm(decided.userId, buildDecisionDm(guild.name, decision === "accept", nextAppealAt))
      .catch((error: unknown) => this.log.warn(`Could not DM ${decided.userId} the decision on ban appeal #${appealId}; their DMs may be closed.`, error));
    this.log.info(`Ban appeal #${appealId} ${decision === "accept" ? "accepted" : "declined"} by ${staffId}.`);
    return decision === "accept" ? "accepted" : "declined";
  }

  private async context(guild: AppealGuild, appeal: BanAppeal, ban: AppealableBan): Promise<AppealContext> {
    const [username, warnings, appeals] = await Promise.all([
      guild.username(appeal.userId).catch(() => appeal.userId),
      this.warnings(guild.id, appeal.userId).catch(() => null),
      this.storage.countAppeals(guild.id, appeal.userId).catch(() => 1),
    ]);
    return { username, ban, warnings, earlierAppeals: Math.max(0, appeals - 1) };
  }
}

export { BanAppealService, type AppealCheck, type AppealGuild, type DecisionResult, type SubmitResult, type WarningReader };
