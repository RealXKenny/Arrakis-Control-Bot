import { MessageFlags, PermissionFlagsBits, type ButtonInteraction, type GuildMember, type MessageCreateOptions } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { readVerifiedRoleId } from "../../community/verification/autoVerify.js";
import { parseReviewButton } from "./newAccountCard.js";
import { discordReviewGuild } from "./NewAccountReviewService.js";

const logger = createLogger("MODERATION");

async function answer(interaction: ButtonInteraction, content: string): Promise<void> {
  await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

/**
 * The Approve and Kick buttons on a new account review card (#80). The card must be the bot's own message in the
 * configured review channel; Approve needs Moderate Members and Kick needs Kick Members, both checked now, at the
 * press, because who can see the channel is not a security boundary. Replies are private; the card itself is edited
 * by the service so every staff member sees who decided.
 */
async function handleNewAccountButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.newAccountReview;
  const parsed = parseReviewButton(interaction.customId);
  if (!service || !parsed || !interaction.guild || interaction.channelId !== service.config.reviewChannelId || interaction.message.author.id !== interaction.client.user?.id) {
    await answer(interaction, "This review button is no longer available here.");
    return;
  }
  const permission = parsed.action === "approve" ? PermissionFlagsBits.ModerateMembers : PermissionFlagsBits.KickMembers;
  if (!interaction.memberPermissions?.has(permission)) {
    await answer(interaction, parsed.action === "approve" ? "You need the Moderate Members permission to approve new members." : "You need the Kick Members permission to kick members.");
    return;
  }
  const dm = async (member: GuildMember, payload: MessageCreateOptions): Promise<void> => { await withDeadline(sendMemberDm(interaction.client, member, payload), 2_000); };
  const guild = discordReviewGuild(interaction.guild, dm);
  const mention = `<@${parsed.userId}>`;
  try {
    if (parsed.action === "approve") {
      const result = await service.approve(guild, parsed.userId, interaction.user.id, readVerifiedRoleId());
      await answer(interaction, {
        approved: `${mention} is approved and can use the server now.`,
        "not-held": `${mention} was already reviewed.`,
        left: `${mention} already left the server.`,
        failed: `The bot couldn't change ${mention}'s roles. Check that its role is above the waiting role and the verified role, and that it has Manage Roles.`,
      }[result]);
      return;
    }
    const result = await service.kick(guild, parsed.userId, interaction.user.id);
    await answer(interaction, {
      kicked: `${mention} is kicked.`,
      "not-held": `${mention} was already reviewed.`,
      left: `${mention} already left the server.`,
      "not-kickable": `The bot can't kick ${mention}. Check its role position and the Kick Members permission.`,
      failed: `Discord refused to kick ${mention}. Try again in a moment.`,
    }[result]);
  } catch (error: unknown) {
    logger.error(`New account review ${parsed.action} failed.`, error);
    await answer(interaction, "Something went wrong. Try again in a moment.");
  }
}

export { handleNewAccountButton };
