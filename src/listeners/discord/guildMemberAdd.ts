import { Events, Listener } from "@sapphire/framework";
import type { GuildMember, MessageCreateOptions } from "discord.js";

import { grantVerifiedRole, readVerifiedRoleId } from "../../modules/community/verification/autoVerify.js";
import { welcomePost } from "../../modules/community/member-posts/memberPosts.js";
import { scopedLogger } from "../../client/logger.js";
import { userRef } from "../../modules/audit/logStyle.js";
import { discordRaidGuild, discordRaidMember } from "../../modules/moderation/raid/RaidModeService.js";
import { discordReviewGuild, discordReviewMember } from "../../modules/moderation/newAccounts/NewAccountReviewService.js";
import { withDeadline } from "../../shared/async/withDeadline.js";
import { sendMemberDm } from "../../shared/discord/memberDm.js";

class GuildMemberAdd extends Listener<typeof Events.GuildMemberAdd> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.GuildMemberAdd });
  }

  /** DMs in the member's language, at most 2 seconds, so a slow DM never holds up the join. */
  private readonly dm = async (target: GuildMember, payload: MessageCreateOptions): Promise<void> => {
    await withDeadline(sendMemberDm(this.container.client, target, payload), 2_000);
  };

  public override async run(member: GuildMember): Promise<void> {
    const verifiedRoleId = readVerifiedRoleId();
    // During raid mode (#79) new members are held for review instead of verified. Holding never blocks the welcome
    // post or the audit line below, so staff still see every join.
    const raidMode = this.container.client.raidMode;
    const raidHeld = raidMode?.status(member.guild.id)
      ? await raidMode.holdJoin(discordRaidGuild(member.guild), discordRaidMember(member), verifiedRoleId).catch((error: unknown) => {
        scopedLogger(this.container.logger, "MODERATION").warn(`Raid mode couldn't hold ${member.id}.`, error);
        return false;
      })
      : false;
    // New account review (#80): an account younger than the configured age waits for staff. Raid mode's hold comes
    // first, so a member is never on both lists; a failure lets them in as usual rather than leaving them stuck.
    const newAccounts = this.container.client.newAccountReview;
    const heldAsNew = !raidHeld && newAccounts
      ? await newAccounts.holdJoin(discordReviewGuild(member.guild, this.dm), discordReviewMember(member, this.dm)).catch((error: unknown) => {
        scopedLogger(this.container.logger, "MODERATION").warn(`New account review couldn't hold ${member.id}.`, error);
        return false;
      })
      : false;
    const held = raidHeld || heldAsNew;
    if (verifiedRoleId && !held) {
      // Members still on Discord's rules screen get the role from the member update listener once they accept.
      const logger = scopedLogger(this.container.logger, "COMMUNITY");
      await grantVerifiedRole(member, verifiedRoleId, { info: (message) => logger.info(message), warn: (message, error) => logger.warn(message, error) });
    }

    // Welcome DM with quick-start buttons (#101). Not for members raid mode or new account review is holding: they
    // can't use the server yet (new accounts get their own DM about the wait) and a raid's accounts shouldn't make the
    // bot send hundreds of DMs. Runs alongside the welcome post, never
    // blocking it; the service logs its own failures.
    const welcomeDms = this.container.client.welcomeDms;
    if (welcomeDms && !held) {
      void welcomeDms.welcome({ id: member.id, guildId: member.guild.id, bot: member.user.bot, serverName: member.guild.name }).catch((error: unknown) => {
        scopedLogger(this.container.logger, "COMMUNITY").warn(`Welcome DM for ${member.id} failed.`, error);
      });
    }

    const { auditLogger } = this.container.client;

    if (auditLogger) {
      await auditLogger.activity("memberJoin", "Member joined", [
        userRef(member.user),
        ...(member.user.createdTimestamp ? [`**Account created:** <t:${Math.floor(member.user.createdTimestamp / 1_000)}:R>`] : []),
        ...(member.guild.memberCount ? [`**Members now:** ${member.guild.memberCount}`] : []),
      ], { footer: [`User ${member.id}`], thumbnail: member.user.displayAvatarURL?.({ size: 128 }) });
    }

    const welcomeChannelId = process.env.WELCOME_CHANNEL_ID;

    if (!welcomeChannelId) {
      return;
    }

    const channel = await member.guild.channels.fetch(welcomeChannelId);

    if (!channel?.isTextBased()) {
      return;
    }

    await channel.send(welcomePost({
      userId: member.id,
      tag: member.user.tag,
      serverName: member.guild.name,
      avatarUrl: member.user.displayAvatarURL?.({ size: 128 }),
      createdAt: member.user.createdTimestamp,
      joinedAt: member.joinedTimestamp,
      memberNumber: member.guild.memberCount,
    }));
  }
}

export { GuildMemberAdd };
