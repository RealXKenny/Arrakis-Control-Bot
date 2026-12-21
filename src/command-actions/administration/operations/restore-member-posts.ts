import { ChatInputCommandInteraction, MessageFlags, SlashCommandBuilder } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { container } from "@sapphire/framework";
import { MemberHistoryRepository } from "../../../infrastructure/database/members/MemberHistoryRepository.js";
import { userRef } from "../../../modules/audit/logStyle.js";
import { planRestore, sendRestore } from "../../../modules/community/member-posts/restoreMemberPosts.js";

let running = false;

const command = {
  data: new SlashCommandBuilder()
    .setName("restore-member-posts")
    .setDescription("Re-post missing welcome and goodbye cards, without pinging anyone.")
    .addBooleanOption((option) => option.setName("confirm").setDescription("Post the cards. Leave off to only see how many there would be.")),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const { client, guild } = interaction;
    const welcomeChannelId = process.env.WELCOME_CHANNEL_ID || undefined;
    const goodbyeChannelId = process.env.GOODBYE_CHANNEL_ID || undefined;
    if (!guild || (!welcomeChannelId && !goodbyeChannelId)) {
      await interaction.reply({ content: "Set `WELCOME_CHANNEL_ID` or `GOODBYE_CHANNEL_ID` first.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (running) {
      await interaction.reply({ content: "Member posts are already being restored.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    running = true;
    let handedOff = false;
    const logger = scopedLogger(container.logger, "COMMUNITY");
    try {
      const auditLogger = client.auditLogger;
      const knownUsers = client.tickets ? await new MemberHistoryRepository(client.tickets.backgroundPool).knownUsers(guild.id) : [];
      const plan = await planRestore({
        client, guild, welcomeChannelId, goodbyeChannelId, knownUsers,
        logChannelIds: [auditLogger.activityChannelId, auditLogger.channels.memberJoin, auditLogger.channels.memberLeave],
      });
      const summary = `${plan.welcomes} welcome and ${plan.goodbyes} goodbye cards (${plan.undatedGoodbyes} goodbyes without a leave date). ${plan.alreadyPosted} already posted.`;
      if (!interaction.options.getBoolean("confirm") || !plan.posts.length) {
        const next = plan.posts.length ? " Run it again with `confirm: True` to post them." : "";
        await interaction.editReply(`Missing: ${summary}${next}`);
        return;
      }
      await interaction.editReply(`Posting ${summary} This takes about ${Math.ceil(plan.posts.length * 2 / 60)} minute(s); the bot log says when it is done.`);
      const channels = {
        welcome: welcomeChannelId ? await guild.channels.fetch(welcomeChannelId) : null,
        goodbye: goodbyeChannelId ? await guild.channels.fetch(goodbyeChannelId) : null,
      };
      handedOff = true;
      // Runs past the interaction's 15-minute window, so the result goes to the log channel.
      void sendRestore(plan.posts, async (kind, message) => {
        const channel = channels[kind];
        if (!channel?.isSendable()) throw new Error(`The ${kind} channel is not sendable.`);
        await channel.send(message);
      }).then(({ sent, failed }) => auditLogger.send("Member posts restored", [
        `**Started by:** ${userRef(interaction.user)}`,
        `**Posted:** ${sent} of ${plan.posts.length}`,
        ...(failed ? [`**Failed:** ${failed}`] : []),
      ])).catch((error: unknown) => logger.error("Restoring member posts stopped.", error))
        .finally(() => { running = false; });
    } finally {
      if (!handedOff) running = false;
    }
  },
};

export const groupedAction = command;
