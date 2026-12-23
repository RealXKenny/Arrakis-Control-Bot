import { container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { readServerMaxPlayers } from "../../../infrastructure/config/playerActivity.js";
import { fetchOnlinePlayerCount } from "../../../modules/players/activity/playerActivity.js";

const data = new SlashCommandBuilder().setName("queue").setDescription("See how many players are on and whether the server is full.");

/** `/server queue` (#136). The Console publishes no queue length, so this never states one. */
function queueMessage(online: number, slots: number): string {
  const head = `🎮 **${online}/${slots}** players online.`;
  return online >= slots
    ? `${head} The server is full, so you may have to wait to get in. The game does not publish how long the queue is.`
    : `${head} There ${slots - online === 1 ? "is **1** free slot" : `are **${slots - online}** free slots`}.`;
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const online = await fetchOnlinePlayerCount(interaction.client.duneApi);
    await interaction.editReply({ content: queueMessage(online, readServerMaxPlayers()) });
  } catch (error: unknown) {
    scopedLogger(container.logger, "SERVER").warn("Unable to read the online players for /server queue.", error);
    await interaction.editReply({ content: "The game server cannot be read right now. Please try again shortly." });
  }
}

const groupedAction = { data, execute };

export { groupedAction, queueMessage };
