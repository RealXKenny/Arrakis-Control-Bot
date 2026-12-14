import { ChannelType, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { runEventAttendance } from "../../../modules/community/events/eventAttendance.js";

const data = new SlashCommandBuilder().setName("event-attendance").setDescription("Mark the signed-up members in the event voice channel as attended.")
  .addChannelOption((option) => option.setName("channel").setDescription("Event voice channel (default: the one you are in).").addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
  .addStringOption((option) => option.setName("event").setDescription("Event id from the dashboard (default: the event that started most recently).").setMaxLength(80));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await runEventAttendance(interaction);
}

export { data };

export const groupedAction = { data, execute };
