import type { SlashCommandSubcommandBuilder } from "discord.js";

export const byId = (name: string, description: string, from: string) => (sub: SlashCommandSubcommandBuilder) => sub
  .setName(name)
  .setDescription(description)
  .addStringOption((option) => option.setName("id").setDescription(from).setRequired(true).setMaxLength(8));
