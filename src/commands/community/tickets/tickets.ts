import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import type { TicketPriority } from "../../../infrastructure/database/tickets/TicketRepository.js";
import { similarTickets } from "../../../modules/tickets/similarTickets.js";
import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Staff: the ticket queue, ticket priority and earlier tickets like this one.";

const data = new SlashCommandBuilder()
  .setName("tickets")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => sub.setName("queue").setDescription("See the open tickets, most urgent and oldest first."))
  .addSubcommand((sub) => sub.setName("priority").setDescription("Set how urgent the ticket in this channel is.")
    .addStringOption((option) => option.setName("level").setDescription("How urgent it is.").setRequired(true)
      .addChoices({ name: "Urgent", value: "urgent" }, { name: "High", value: "high" }, { name: "Normal", value: "normal" }, { name: "Low", value: "low" })))
  .addSubcommand((sub) => sub.setName("similar").setDescription("Find closed tickets like the one in this channel."));

const MARK: Record<TicketPriority, string> = { urgent: "🔴 Urgent", high: "🟠 High", normal: "Normal", low: "Low" };

/** `/tickets` (#200, #230, #131): only staff can run it and only they see the answer. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const answer = async (content: string): Promise<void> => { await interaction.editReply({ content: content.slice(0, 1900), allowedMentions: { parse: [] } }); };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!hasStaffRole(await resolveActingMember(interaction))) return answer("You need a configured staff role to use this command.");
  const tickets = interaction.client.tickets;
  if (!tickets || !interaction.guildId) return answer("Tickets need the bot's database (DATABASE_URL).");
  const sub = interaction.options.getSubcommand(true);

  if (sub === "queue") {
    const open = await tickets.queue(interaction.guildId);
    if (!open.length) return answer("No tickets are open.");
    const lines = open.slice(0, 20).map((ticket) =>
      `${MARK[ticket.priority]} · <#${ticket.channelId}> · ${ticket.subject.slice(0, 60)} · <t:${Math.floor(ticket.createdAt.getTime() / 1000)}:R> · ${ticket.claimedBy ? `<@${ticket.claimedBy}>` : "unclaimed"}`);
    if (open.length > lines.length) lines.push(`… and ${open.length - lines.length} more.`);
    return answer(lines.join("\n"));
  }
  if (sub === "priority") {
    const level = interaction.options.getString("level", true) as TicketPriority;
    return answer(await tickets.setPriority(interaction.channelId, level) ? `Priority set to ${level}.` : "Run this inside an open ticket channel.");
  }
  const current = await tickets.findByChannel(interaction.channelId);
  if (!current) return answer("Run this inside a ticket channel.");
  const found = similarTickets(current, await tickets.recentClosed(interaction.guildId));
  return answer(found.length ? found.map((ticket) => `#${ticket.id} · ${ticket.category} · ${ticket.subject}`).join("\n") : "No earlier ticket looks like this one.");
}

class TicketsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "tickets", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { TicketsCommand, data, execute };
