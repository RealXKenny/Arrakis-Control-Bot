import { withTranslateButton } from "../../shared/discord/translateButton.js";
import { Events, Listener } from "@sapphire/framework";
import { GuildMember, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type MessageCreateOptions } from "discord.js";

import { createContainer, createV2Response } from "../../shared/discord/componentFactory.js";
import { createMemberBanner } from "../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";
import { scopedLogger } from "../../client/logger.js";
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

    await auditLogger?.sendTo(auditLogger.activityChannelId, "Member left", [`**User:** ${member.user.tag} (${member.id})`, `**Guild:** ${member.guild.name}`]);

    const goodbyeChannelId = process.env.GOODBYE_CHANNEL_ID;

    if (!goodbyeChannelId) {
      return;
    }

    const channel = await member.guild.channels.fetch(goodbyeChannelId);

    if (!channel?.isTextBased()) {
      return;
    }

    const banner = await createMemberBanner({
      artwork: "goodbye",
      filename: "member-goodbye.png",
      title: "Goodbye",
      member,
    });

    const mediaGallery = new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder()
      .setURL("attachment://member-goodbye.png")
      .setDescription(`Departure card for ${member.user.tag}`));

    const container = createContainer({
      title: "## A Member Has Left",
      body: `**${member.user.tag}** has left **${member.guild.name}**.\n\n` + "We wish them well.",
      color: PANEL_COLORS.accent,
    }).addMediaGalleryComponents(mediaGallery);

    const response = createV2Response([container], [banner]);

    await channel.send(withTranslateButton<MessageCreateOptions>({
      components: response.components,
      files: response.files,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: {
        parse: [],
      },
    }));
  }
}

export { GuildMemberRemove };
