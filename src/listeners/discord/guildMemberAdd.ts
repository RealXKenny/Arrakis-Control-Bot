import { withTranslateButton } from "../../shared/discord/translateButton.js";
import { Events, Listener } from "@sapphire/framework";
import { GuildMember, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type MessageCreateOptions } from "discord.js";

import { createContainer, createV2Response } from "../../shared/discord/componentFactory.js";
import { createMemberBanner } from "../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";
import { grantVerifiedRole, readVerifiedRoleId } from "../../modules/community/verification/autoVerify.js";
import { scopedLogger } from "../../client/logger.js";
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
      await auditLogger.sendTo(auditLogger.activityChannelId, "Member joined", [`**User:** ${member.user.tag} (${member.id})`, `**Guild:** ${member.guild.name}`]);
    }

    const welcomeChannelId = process.env.WELCOME_CHANNEL_ID;

    if (!welcomeChannelId) {
      return;
    }

    const channel = await member.guild.channels.fetch(welcomeChannelId);

    if (!channel?.isTextBased()) {
      return;
    }

    const banner = await createMemberBanner({
      artwork: "welcome",
      filename: "member-welcome.png",
      title: "Welcome",
      member,
    });

    const mediaGallery = new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder()
      .setURL("attachment://member-welcome.png")
      .setDescription(`Welcome card for ${member.user.tag}`));

    const container = createContainer({
      title: "## Welcome aboard!",
      body: `Welcome ${member} to **${member.guild.name}**.\n\n` + "Say hello, read the rules, and pick your roles to get started.",
      color: PANEL_COLORS.accent,
    }).addMediaGalleryComponents(mediaGallery);

    const response = createV2Response([container], [banner]);

    await channel.send(withTranslateButton<MessageCreateOptions>({
      components: response.components,
      files: response.files,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: {
        users: [member.id],
      },
    }));
  }
}

export { GuildMemberAdd };
