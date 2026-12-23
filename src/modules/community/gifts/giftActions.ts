import { container } from "@sapphire/framework";
import { MessageFlags, PermissionFlagsBits, type ChatInputCommandInteraction } from "discord.js";
import { randomInt } from "node:crypto";

import { scopedLogger } from "../../../client/logger.js";
import type { GiftEntry } from "../../../infrastructure/database/gifts/GiftExchangeRepository.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";

const MINIMUM_MEMBERS = 3;

/** One shuffled circle: everyone gives once, receives once and never draws themselves. */
function circle(userIds: string[], random: (max: number) => number = randomInt): Map<string, string> {
  const order = [...userIds];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = random(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return new Map(order.map((userId, index) => [userId, order[(index + 1) % order.length]!]));
}

function assignmentText(entry: GiftEntry, entries: readonly GiftEntry[]): string {
  const wishlist = entries.find((other) => other.userId === entry.recipientId)?.wishlist;
  return [`You are giving to <@${entry.recipientId}>.`, ...(wishlist ? [`Their wishlist: ${wishlist}`] : [])].join("\n");
}

async function runGiftCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const say = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const gifts = interaction.client.gifts;
  const guildId = interaction.guildId;
  if (!gifts || !guildId) {
    await say("The gift exchange needs the bot's database.");
    return;
  }
  const userId = interaction.user.id;
  const action = interaction.options.getSubcommand();
  if ((action === "draw" || action === "reset") && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await say("Only members with Manage Server can do that.");
    return;
  }

  if (action === "join") {
    const wishlist = interaction.options.getString("wishlist")?.trim() ?? "";
    const joined = await gifts.join(guildId, userId, wishlist);
    await say(joined ? "You are in the gift exchange." : "The names are already drawn, so sign-ups are closed.");
    return;
  }
  if (action === "leave") {
    const result = await gifts.leave(guildId, userId);
    await say(result === "left" ? "You have left the gift exchange." : result === "drawn" ? "The names are already drawn, so sign-ups are closed." : "You are not in the gift exchange.");
    return;
  }
  if (action === "reset") {
    await gifts.reset(guildId);
    await say("The gift exchange has been cleared.");
    return;
  }
  if (action === "draw") {
    const drawn = await gifts.draw(guildId, MINIMUM_MEMBERS, circle);
    if (!drawn) {
      const entries = await gifts.list(guildId);
      await say(entries.some((entry) => entry.recipientId) ? "The names are already drawn, so sign-ups are closed." : "At least 3 members are needed for a draw.");
      return;
    }
    let failed = 0;
    for (const entry of drawn) {
      try {
        const user = await interaction.client.users.fetch(entry.userId);
        await sendMemberDm(interaction.client, user, { content: assignmentText(entry, drawn), allowedMentions: { parse: [] } });
      } catch (error: unknown) {
        failed += 1;
        scopedLogger(container.logger, "GIFTS").debug("Could not DM a gift exchange assignment.", error);
      }
    }
    await say(`Names drawn for ${drawn.length} members.\nDMs that could not be sent: ${failed}. Those members can use \`/gifts status\`.`);
    return;
  }

  const entries = await gifts.list(guildId);
  const mine = entries.find((entry) => entry.userId === userId);
  const state = !mine ? "You have not joined yet. Use `/gifts join`." : mine.recipientId ? assignmentText(mine, entries) : "You are signed up. Names are not drawn yet.";
  await say(`${state}\nMembers signed up: ${entries.length}`);
}

export { MINIMUM_MEMBERS, assignmentText, circle, runGiftCommand };
