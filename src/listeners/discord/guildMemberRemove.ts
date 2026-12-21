import { Events, Listener } from "@sapphire/framework";
import type { GuildMember } from "discord.js";

import { goodbyePost } from "../../modules/community/member-posts/memberPosts.js";
import { scopedLogger } from "../../client/logger.js";
import { userRef } from "../../modules/audit/logStyle.js";
import { discordReviewGuild } from "../../modules/moderation/newAccounts/NewAccountReviewService.js";

class GuildMemberRemove extends Listener<typeof Events.GuildMemberRemove> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.GuildMemberRemove });
  }

  public override async run(member: GuildMember): Promise<void> {
    const { auditLogger, newAccountReview } = this.container.client;
    // New account review (#80): a held member who leaves is taken off the list and their card says so.
    if (newAccountReview?.isHeld(member.guild.id, member.id)) {
      void newAccountReview.memberLeft(discordReviewGuild(member.guild, () => Promise.resolve()), member.id).catch((error: unknown) => {
        scopedLogger(this.container.logger, "MODERATION").warn(`New account review couldn't close the hold for ${member.id}.`, error);
      });
    }

    await auditLogger?.activity("memberLeave", "Member left", [
      userRef(member.user),
      ...(member.joinedTimestamp ? [`**Joined:** <t:${Math.floor(member.joinedTimestamp / 1_000)}:R>`] : []),
      ...(member.guild.memberCount ? [`**Members now:** ${member.guild.memberCount}`] : []),
    ], { footer: [`User ${member.id}`], thumbnail: member.user.displayAvatarURL?.({ size: 128 }) });

    const goodbyeChannelId = process.env.GOODBYE_CHANNEL_ID;

    if (!goodbyeChannelId) {
      return;
    }

    const channel = await member.guild.channels.fetch(goodbyeChannelId);

    if (!channel?.isTextBased()) {
      return;
    }

    await channel.send(goodbyePost({
      userId: member.id,
      tag: member.user.tag,
      serverName: member.guild.name,
      avatarUrl: member.user.displayAvatarURL?.({ size: 128 }),
      joinedAt: member.joinedTimestamp,
      leftAt: Date.now(),
    }));
  }
}

export { GuildMemberRemove };
