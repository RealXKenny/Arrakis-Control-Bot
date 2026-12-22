import { createHash } from "node:crypto";
import {
  ContainerBuilder,
  escapeMarkdown,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
  type MessageCreateOptions,
} from "discord.js";
import type { LevelRoleConfig } from "../../../infrastructure/config/leveling.js";
import type { LevelEvent, LevelProfile, LevelStorage } from "../../../infrastructure/database/leveling/LevelRepository.js";
import { achievementProgressLabel, achievementsByIds, eligibleAchievements, highestAchievementPerKind, type LevelAchievement } from "./achievements.js";
import { cardTheme, type CardTheme } from "./cardThemes.js";
import { ACHIEVEMENT_CARD_FILENAMES, LEVEL_UP_CARD_FILENAME, createAchievementCard, createLevelUpCard } from "./announcementCards.js";
import type { CommunityXpService } from "./CommunityXpService.js";
import { LEVEL_ROLE_TIERS, roleTierForLevel } from "./levelRoles.js";
import { MESSAGE_REPEAT_WINDOW_MS, MESSAGE_XP_COOLDOWN_MS, VOICE_XP_COOLDOWN_MS, XP_PER_VOICE_MINUTE, levelForXp, messageXp } from "./levelProgress.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { AchievementRewardsRefusedError, type AchievementReward } from "../../../infrastructure/http/dashboard/DashboardAchievementsClient.js";

/** Reports unlocked achievements to the dashboard, which credits their Solaris rewards to the member's player bank. */
export interface AchievementRewardReporter {
  report(input: { userId: string; guildId: string; unlocked: readonly string[] }): Promise<{ rewards: AchievementReward[] }>;
}

const RECENT_AWARD_LIMIT = 50_000;

const EVENT_CACHE_MS = 15_000;
const VOICE_TICK_MS = 60_000;

class LevelingService {
  private voiceTimer?: ReturnType<typeof setInterval>;
  private voiceTickRunning = false;
  private readonly eventCache = new Map<string, { event: LevelEvent | null; expiresAt: number }>();
  /** Last successful message award per guild member; skips database work inside the cooldown. The database stays authoritative. */
  private readonly recentAwards = new Map<string, number>();
  private readonly invalidAnnouncementChannelWarnings = new Set<string>();

  public constructor(
    private readonly client: Client,
    private readonly storage: LevelStorage,
    private readonly roleConfig: Readonly<LevelRoleConfig> = {},
    private readonly reportError: (message: string, error: unknown) => void = () => undefined,
    private readonly rewards?: AchievementRewardReporter,
    /** Staff-set boosts and level roles from the dashboard (#88). */
    private readonly extras?: CommunityXpService,
  ) {}

  public async initialize(): Promise<void> {
    await this.storage.initialize();
    await this.extras?.initialize();
  }

  public start(): void {
    if (this.voiceTimer) return;
    // Dev note: Voice XP is harvested by the minute; even Shai-Hulud respects the cooldown.
    this.voiceTimer = setInterval(() => {
      void this.extras?.tick();
      void this.awardVoiceActivity();
    }, VOICE_TICK_MS);
  }

  public stop(): void {
    if (this.voiceTimer) clearInterval(this.voiceTimer);
    this.voiceTimer = undefined;
  }

  public profile(guildId: string, userId: string): Promise<LevelProfile> {
    return this.storage.profile(guildId, userId);
  }

  public async achievements(guildId: string, userId: string): Promise<{ profile: LevelProfile; unlockedIds: string[]; secretFinders: Map<string, number> }> {
    const [profile, unlockedIds, secretFinders] = await Promise.all([
      this.storage.profile(guildId, userId),
      this.storage.achievementIds(guildId, userId),
      this.storage.secretFinders(guildId),
    ]);
    return { profile, unlockedIds, secretFinders };
  }

  public async cardTheme(guildId: string, userId: string): Promise<CardTheme> {
    return cardTheme(await this.storage.cardTheme(guildId, userId));
  }

  public setCardTheme(guildId: string, userId: string, theme: CardTheme): Promise<void> {
    return this.storage.setCardTheme(guildId, userId, theme);
  }

  public leaderboard(guildId: string, limit = 10): Promise<LevelProfile[]> {
    return this.storage.leaderboard(guildId, limit);
  }

  public async multiplier(member: GuildMember): Promise<number> {
    const event = await this.eventForGuild(member.guild.id);
    return this.memberMultiplier(member, event, Date.now());
  }

  public async scheduleEvent(guildId: string, startsAt: Date, durationMinutes: number, createdBy: string): Promise<LevelEvent> {
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 10_080) {
      throw new Error("Double-XP duration must be between 15 minutes and 7 days.");
    }
    const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);
    const event = await this.storage.scheduleEvent(guildId, startsAt, endsAt, createdBy);
    this.eventCache.delete(guildId);
    return event;
  }

  public eventStatus(guildId: string): Promise<LevelEvent | null> {
    return this.eventForGuild(guildId, true);
  }

  public async stopEvent(guildId: string): Promise<boolean> {
    const stopped = await this.storage.stopEvent(guildId);
    this.eventCache.delete(guildId);
    return stopped;
  }

  public roleStatus(guild: Guild): Array<{ name: string; level: number; configured: boolean; present: boolean; manageable: boolean }> {
    return LEVEL_ROLE_TIERS.map((tier) => {
      const roleId = this.roleConfig[tier.configKey];
      const role = roleId ? guild.roles.cache.get(roleId) : undefined;
      return { name: tier.name, level: tier.level, configured: Boolean(roleId), present: Boolean(role), manageable: role?.editable ?? false };
    });
  }

  public async handleMessage(message: Message): Promise<void> {
    // Dev note: Bots farming bot XP would be efficient, unsettling, and terrible for morale.
    if (!message.guildId || !message.guild || !message.member || message.author.bot || message.webhookId || message.system || message.content.trim().length < 3) return;

    const awardKey = `${message.guildId}:${message.author.id}`;
    const now = Date.now();
    if (now - (this.recentAwards.get(awardKey) ?? 0) < MESSAGE_XP_COOLDOWN_MS) return;

    const event = await this.eventForGuild(message.guildId);
    const multiplier = this.memberMultiplier(message.member, event, Date.now());
    const baseXp = messageXp(message.content, message.attachments.size, Boolean(message.reference));
    const awardedXp = baseXp * multiplier;
    const fingerprint = createHash("sha256").update(normalizeMessage(message.content)).digest("hex");
    const profile = await this.storage.awardMessageXp(
      message.guildId,
      message.author.id,
      awardedXp,
      MESSAGE_XP_COOLDOWN_MS,
      fingerprint,
      MESSAGE_REPEAT_WINDOW_MS,
    );
    if (!profile) return;
    this.rememberAward(awardKey, now);

    const newLevel = levelForXp(profile.xp);
    const previousLevel = levelForXp(Math.max(0, profile.xp - awardedXp));
    await this.extras?.syncRoles(message.member, newLevel);
    await this.syncMemberRole(message.member, newLevel);
    await this.announceProgress(message.member, profile, previousLevel, newLevel);
  }

  public async awardVoiceActivity(): Promise<void> {
    if (this.voiceTickRunning) return;
    this.voiceTickRunning = true;
    try {
      for (const guild of this.client.guilds.cache.values()) await this.awardGuildVoiceActivity(guild);
    } catch (error: unknown) {
      this.reportError("Unable to award voice activity XP.", error);
    } finally {
      this.voiceTickRunning = false;
    }
  }

  private async awardGuildVoiceActivity(guild: Guild): Promise<void> {
    const event = await this.eventForGuild(guild.id);
    for (const channel of guild.channels.cache.values()) {
      if (!channel.isVoiceBased() || channel.id === guild.afkChannelId) continue;
      const members = [...channel.members.values()].filter(isEligibleVoiceMember);
      if (members.length < 2) continue;

      for (const member of members) {
        try {
          const multiplier = this.memberMultiplier(member, event, Date.now());
          const awardedXp = XP_PER_VOICE_MINUTE * multiplier;
          const profile = await this.storage.awardVoiceXp(guild.id, member.id, awardedXp, VOICE_XP_COOLDOWN_MS);
          if (profile) {
            const newLevel = levelForXp(profile.xp);
            const previousLevel = levelForXp(Math.max(0, profile.xp - awardedXp));
            await this.extras?.syncRoles(member, newLevel);
            await this.syncMemberRole(member, newLevel);
            await this.announceProgress(member, profile, previousLevel, newLevel);
          }
        } catch (error: unknown) {
          this.reportError(`Unable to award voice XP to member ${member.id} in guild ${guild.id}.`, error);
        }
      }
    }
  }

  /** A dashboard boost and a `/level event` never stack with each other, only with the booster bonus. */
  private memberMultiplier(member: GuildMember, event: LevelEvent | null, now: number): number {
    const boosted = this.extras?.boostActive(member.guild.id, now) ? { guildId: member.guild.id, startsAt: new Date(0), endsAt: new Date(now + 1), createdBy: "dashboard" } : event;
    return activityMultiplier(member, boosted, now);
  }

  private async announceProgress(
    member: GuildMember,
    profile: LevelProfile,
    previousLevel: number,
    newLevel: number,
  ): Promise<void> {
    const destination = this.announcementDestination(member.guild);
    if (!destination) return;
    const eligible = eligibleAchievements(profile);
    const claimedIds = await this.storage.claimAchievements(profile.guildId, profile.userId, eligible.map((achievement) => achievement.id));
    const achievements = highestAchievementPerKind(achievementsByIds(claimedIds));
    const rewards = claimedIds.length > 0 ? await this.payAchievementRewards(profile) : new Map<string, AchievementReward>();

    if (newLevel > previousLevel) await this.sendLevelUpAnnouncement(destination, member, profile, newLevel);
    for (const achievement of achievements) await this.sendAchievementAnnouncement(destination, member, achievement, rewards.get(achievement.id));
  }

  /**
   * Sends every achievement the member has unlocked to the dashboard, which pays each unpaid reward into their bank
   * once. A dashboard that is down, older or refuses only costs the reward line on the announcement: the dashboard
   * catches up the next time an achievement unlocks, and waiting rewards stay collectable on its Achievements page.
   */
  private async payAchievementRewards(profile: LevelProfile): Promise<Map<string, AchievementReward>> {
    if (!this.rewards) return new Map();
    try {
      // Secrets pay nothing, and the dashboard only knows the ordinary achievements.
      const unlocked = (await this.storage.achievementIds(profile.guildId, profile.userId)).filter((id) => !id.startsWith("secret-"));
      const result = await this.rewards.report({ userId: profile.userId, guildId: profile.guildId, unlocked });
      return new Map(result.rewards.map((reward) => [reward.id, reward]));
    } catch (error: unknown) {
      // Restricted members, other servers and older dashboards are expected refusals, not faults.
      if (error instanceof AchievementRewardsRefusedError && error.reason !== "busy" && error.reason !== "failed") return new Map();
      this.reportError(`Unable to report achievement rewards for member ${profile.userId} in guild ${profile.guildId}.`, error);
      return new Map();
    }
  }

  private announcementDestination(guild: Guild): AnnouncementDestination | null {
    const channelId = this.roleConfig.announcementChannelId;
    if (!channelId) return null;
    const channel = guild.channels.cache.get(channelId);
    if (!channel?.isSendable()) {
      const warningKey = `${guild.id}:${channelId}`;
      // Dev note: One warning is enough; shouting into a missing channel does not make it more present.
      if (!this.invalidAnnouncementChannelWarnings.has(warningKey)) {
        this.invalidAnnouncementChannelWarnings.add(warningKey);
        this.reportError(`Level announcement channel ${channelId} is missing or not sendable in guild ${guild.id}.`, new Error("Invalid level announcement channel"));
      }
      return null;
    }
    this.invalidAnnouncementChannelWarnings.delete(`${guild.id}:${channelId}`);
    return channel;
  }

  private async sendLevelUpAnnouncement(destination: AnnouncementDestination, member: GuildMember, profile: LevelProfile, level: number): Promise<void> {
    const displayName = member.displayName;
    const image = await createLevelUpCard({ user: member.user, displayName, profile, level });
    const card = new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(`## 🌟 Level up, ${escapeMarkdown(displayName)}. You have advanced to level ${level}.`))
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${LEVEL_UP_CARD_FILENAME}`)
          .setDescription(`${displayName} advanced to community level ${level}`),
      ));
    await destination.send(announcementPayload(card, image));
  }

  private async sendAchievementAnnouncement(destination: AnnouncementDestination, member: GuildMember, achievement: LevelAchievement, reward?: AchievementReward): Promise<void> {
    const displayName = member.displayName;
    const image = await createAchievementCard({ user: member.user, displayName, achievement });
    const card = new ContainerBuilder()
      .setAccentColor(achievementColor(achievement))
      .addTextDisplayComponents((text) => text.setContent(
        `## 🏆 Congratulations to ${escapeMarkdown(displayName)} — achievement unlocked: ${escapeMarkdown(achievement.name)} (${achievement.tier})!\n-# ${achievementProgressLabel(achievement)}${rewardLine(reward)}`,
      ))
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${ACHIEVEMENT_CARD_FILENAMES[achievement.kind]}`)
          .setDescription(`${displayName} unlocked ${achievement.name} (${achievement.tier})`),
      ));
    await destination.send(announcementPayload(card, image));
  }

  private async syncMemberRole(member: GuildMember, level: number): Promise<void> {
    const tier = roleTierForLevel(level);
    const levelRoles = LEVEL_ROLE_TIERS
      .map((candidate) => this.roleConfig[candidate.configKey])
      .filter((roleId) => roleId !== undefined)
      .map((roleId) => member.guild.roles.cache.get(roleId))
      .filter((role) => role !== undefined);
    const targetId = tier ? this.roleConfig[tier.configKey] : undefined;
    const target = targetId ? member.guild.roles.cache.get(targetId) : undefined;
    // Dev note: A missing promotion badge should not strip the one the traveler already earned.
    if (tier && !target) return;
    const assignedObsolete = levelRoles.filter((role) => role.id !== target?.id && member.roles.cache.has(role.id));
    const blocked = assignedObsolete.find((role) => !role.editable);
    if (blocked) throw new Error(`Level role ${blocked.name} is above the bot's highest role.`);

    if (assignedObsolete.length) await member.roles.remove(assignedObsolete, "Community level tier updated");
    if (target && !member.roles.cache.has(target.id)) {
      if (!target.editable) throw new Error(`Level role ${target.name} is above the bot's highest role.`);
      await member.roles.add(target, `Reached community level ${level}`);
    }
  }

  private rememberAward(key: string, at: number): void {
    if (this.recentAwards.size >= RECENT_AWARD_LIMIT) {
      for (const [entry, awardedAt] of this.recentAwards) if (at - awardedAt >= MESSAGE_XP_COOLDOWN_MS) this.recentAwards.delete(entry);
      if (this.recentAwards.size >= RECENT_AWARD_LIMIT) this.recentAwards.clear();
    }
    this.recentAwards.set(key, at);
  }

  private async eventForGuild(guildId: string, fresh = false): Promise<LevelEvent | null> {
    const now = Date.now();
    const cached = this.eventCache.get(guildId);
    if (!fresh && cached && cached.expiresAt > now) return cached.event;
    const event = await this.storage.upcomingEvent(guildId);
    this.eventCache.set(guildId, { event, expiresAt: Math.min(now + EVENT_CACHE_MS, event?.endsAt.getTime() ?? now + EVENT_CACHE_MS) });
    return event;
  }
}

interface AnnouncementDestination {
  send(options: MessageCreateOptions): Promise<unknown>;
}

function announcementPayload(card: ContainerBuilder, image: Awaited<ReturnType<typeof createLevelUpCard>>): MessageCreateOptions {
  return {
    components: [card],
    files: [image],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

/** The reward line under an achievement announcement: paid into the bank, or waiting on the dashboard. */
function rewardLine(reward: AchievementReward | undefined): string {
  if (!reward?.amount || reward.state === "none") return "";
  const amount = Number(reward.amount).toLocaleString("en-US");
  // Dev note: the spice must flow, and so must the Solaris.
  return reward.state === "paid"
    ? `\n-# 💰 ${amount} Solaris paid into their player bank`
    : `\n-# 💰 ${amount} Solaris reward waiting on the dashboard's Achievements page`;
}

function achievementColor(achievement: LevelAchievement): number {
  if (achievement.kind === "message") return PANEL_COLORS.warning;
  if (achievement.kind === "voice") return PANEL_COLORS.info;
  return PANEL_COLORS.violet;
}

function activityMultiplier(member: GuildMember, event: LevelEvent | null, now: number): number {
  const boosterMultiplier = member.premiumSince ? 2 : 1;
  const eventMultiplier = event && event.startsAt.getTime() <= now && event.endsAt.getTime() > now ? 2 : 1;
  return boosterMultiplier * eventMultiplier;
}

function isEligibleVoiceMember(member: GuildMember): boolean {
  // A muted member is not taking part (#125): an open seat left in voice overnight earns nothing and keeps nobody else earning.
  return !member.user.bot && !member.voice.selfDeaf && !member.voice.serverDeaf && !member.voice.suppress && !member.voice.selfMute && !member.voice.serverMute;
}

function normalizeMessage(content: string): string {
  return content.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export { LevelingService, activityMultiplier };
