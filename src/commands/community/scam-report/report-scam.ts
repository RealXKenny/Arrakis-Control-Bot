import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { loadLogChannels } from "../../../modules/audit/logChannels.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Privately tell staff about a scam message someone sent you.";
const WINDOW_MS = 10 * 60_000;
/** One report per member in this time, so the staff channel cannot be flooded. */
const recent = new Map<string, number>();

const data = new SlashCommandBuilder()
  .setName("report-scam")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((option) => option.setName("sender").setDescription("Who sent it to you.").setRequired(true))
  .addStringOption((option) => option.setName("message").setDescription("Paste what they sent. Links in it are not clickable for staff.").setRequired(true).setMaxLength(1500));

const staffChannelId = (): string | undefined => loadLogChannels().moderation ?? process.env.AUDIT_CHANNEL_ID?.trim();

/** Breaks links apart so nobody on staff opens one by accident. */
const defang = (text: string): string => text.replace(/https?:\/\//gi, (scheme) => scheme.replace("tt", "xx")).replace(/\.(?=[a-z]{2,}\b)/gi, "[.]");

/** `/report-scam` (#213): a scam direct message can't be reported from the server, so the member pastes it here. */
async function execute(interaction: ChatInputCommandInteraction, now = Date.now()): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const answer = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  const channelId = staffChannelId();
  const channel = channelId && interaction.guild ? await interaction.guild.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.isSendable()) return answer("Scam reports are not set up here. Please open a ticket instead.");
  const last = recent.get(interaction.user.id);
  if (last !== undefined && now - last < WINDOW_MS) return answer("You sent a report a few minutes ago. Please wait a little before the next one.");
  for (const [userId, at] of recent) if (now - at >= WINDOW_MS) recent.delete(userId);
  const sender = interaction.options.getUser("sender", true);
  const pasted = defang(interaction.options.getString("message", true).trim()).replaceAll("```", "'''");
  try {
    await channel.send({ content: [`**Scam DM report** from <@${interaction.user.id}>`, `**Sender:** <@${sender.id}> (${escapeMarkdown(sender.tag)}, ${sender.id})`, "```", pasted, "```"].join("\n"), allowedMentions: { parse: [] } });
  } catch {
    return answer("The report couldn't be sent. Please open a ticket instead.");
  }
  recent.set(interaction.user.id, now);
  await answer("Thank you. Staff have your report. Don't open any links it contained, and you can block the sender.");
}

class ReportScamCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "report-scam", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { ReportScamCommand, data, defang, execute };
