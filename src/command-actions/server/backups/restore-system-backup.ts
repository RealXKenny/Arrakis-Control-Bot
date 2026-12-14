import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { startSystemRestore } from "../../../modules/server/backups/systemRestore.js";

const CHOICES = [
  { name: "Adopt the backup's", value: "adopt-backup" },
  { name: "Keep this server's", value: "keep-current" },
] as const;

const data = new SlashCommandBuilder().setName("restore-system-backup").setDescription("Preview an encrypted system backup restore, then confirm it.")
  .addStringOption((option) => option.setName("backup").setDescription("Exact system backup archive name.").setRequired(true).setMaxLength(255))
  .addStringOption((option) => option.setName("identity").setDescription("Battlegroup identity, when the archive's differs from this server's.").addChoices(...CHOICES))
  .addStringOption((option) => option.setName("audit-log").setDescription("Admin audit log, when both the archive and this server have one.").addChoices(...CHOICES));

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await startSystemRestore(interaction);
}

export { data };

export const groupedAction = { data, execute };
