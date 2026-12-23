import { ChannelType, type Client, type Guild, type GuildMember, type TextChannel } from "discord.js";

import type { TicketRecord } from "../../../infrastructure/database/tickets/TicketRepository.js";
import { TicketDeskUnsupportedError, type DeskAction, type DeskResult, type DeskTicket, type DashboardTicketDeskClient } from "../../../infrastructure/http/dashboard/DashboardTicketDeskClient.js";
import { hasStaffRole, getConfiguredStaffRoleIds } from "../../../support/access/staffAccess.js";
import { escapeDiscordText } from "../ticketArchive.js";
import { buildTicketCard, closeTicket, reopenTicket, ticketStaffRole } from "../ticketService.js";

const IDLE_MS = 10_000;
const WATCHING_MS = 2_500;

interface TicketDeskLog {
  info(message: string): void;
  warn(message: string): void;
}

/** A refusal staff should read on the dashboard. */
class DeskRefusal extends Error {}

/**
 * Lets staff work tickets from the dashboard. Every write happens here, with the bot's own ticket rules: the dashboard
 * only asks, and the member asking is checked again against Discord before anything is done.
 */
class TicketDeskService {
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  private results: DeskResult[] = [];
  private failing = false;

  public constructor(private readonly client: Client, private readonly desk: Pick<DashboardTicketDeskClient, "sync">, private readonly guildId: string, private readonly log: TicketDeskLog) {}

  public start(): void {
    if (this.timer || this.stopped || !this.client.guilds.cache.has(this.guildId)) return;
    this.schedule(0);
  }

  public stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** One check with the dashboard and the jobs it asked for; resolves with the wait before the next one. */
  public async check(): Promise<number> {
    const guild = this.client.guilds.cache.get(this.guildId);
    if (!guild || !this.client.tickets) return IDLE_MS;
    const sent = this.results;
    const answer = await this.desk.sync(await this.snapshot(guild), sent);
    this.results = this.results.slice(sent.length);
    for (const action of answer.actions) this.results.push(await this.run(guild, action));
    // Report finished jobs at once, so the dashboard shows the outcome without waiting.
    return answer.actions.length > 0 ? 250 : answer.watching ? WATCHING_MS : IDLE_MS;
  }

  public async run(guild: Guild, action: DeskAction): Promise<DeskResult> {
    try {
      return { id: action.id, ok: true, message: await this.perform(guild, action) };
    } catch (error) {
      const expected = error instanceof DeskRefusal || (error instanceof Error && ["TicketPermissionError", "TicketClaimedByAnotherStaffError"].includes(error.name));
      if (!expected) this.log.warn(`Dashboard ticket ${action.type} on #${action.ticketId} failed: ${error instanceof Error ? error.message : String(error)}`);
      return { id: action.id, ok: false, message: expected ? (error as Error).message.slice(0, 300) : "The bot could not do that. Check the bot log." };
    }
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.check()
        .then((next) => {
          this.failing = false;
          this.schedule(next);
        })
        .catch((error: unknown) => {
          if (error instanceof TicketDeskUnsupportedError) {
            this.log.warn(`${error.message}; the ticket desk is off until the bot restarts.`);
            return;
          }
          if (!this.failing) this.log.warn(`Ticket desk check failed: ${error instanceof Error ? error.message : String(error)}`);
          this.failing = true;
          this.schedule(IDLE_MS * 3);
        });
    }, delay);
    this.timer.unref?.();
  }

  private async snapshot(guild: Guild): Promise<DeskTicket[]> {
    const tickets = await this.client.tickets!.deskList(guild.id);
    const names = new Map<string, string>();
    const name = async (id: string): Promise<string> => {
      let known = names.get(id) ?? guild.members.cache.get(id)?.displayName;
      known ??= await this.client.users.fetch(id).then((user) => user.displayName).catch(() => "Former member");
      names.set(id, known);
      return known.slice(0, 100);
    };
    const rows: DeskTicket[] = [];
    for (const ticket of tickets) {
      const categoryRole = ticketStaffRole(this.client.ticketRouting, ticket.category);
      rows.push({
        id: ticket.id,
        status: ticket.status === "closed" ? "closed" : "open",
        category: ticket.category.slice(0, 100),
        subject: ticket.subject.slice(0, 200),
        description: ticket.description.slice(0, 1_000),
        openerId: ticket.openerId,
        openerName: await name(ticket.openerId),
        claimedBy: ticket.claimedBy,
        claimedByName: ticket.claimedBy ? await name(ticket.claimedBy) : null,
        createdAt: ticket.createdAt.toISOString(),
        closedAt: ticket.closedAt?.toISOString() ?? null,
        channelId: ticket.status === "open" ? ticket.channelId : null,
        character: ticket.duneAccount?.characterName?.slice(0, 100) ?? null,
        staffRoleIds: [...new Set([...getConfiguredStaffRoleIds(), ...(categoryRole ? [categoryRole] : [])])],
      });
    }
    return rows;
  }

  private async perform(guild: Guild, action: DeskAction): Promise<string> {
    const ticket = await this.client.tickets!.findById(action.ticketId);
    if (!ticket || ticket.guildId !== guild.id) throw new DeskRefusal("That ticket does not exist.");
    const member = await guild.members.fetch({ user: action.actorId, force: true }).catch(() => null);
    const categoryRole = ticketStaffRole(this.client.ticketRouting, ticket.category);
    const allowed = member !== null && (hasStaffRole(member as GuildMember | null) === true || Boolean(categoryRole && member.roles.cache.has(categoryRole)));
    if (!member || !allowed) {
      throw new DeskRefusal("Your Discord roles do not let you work on this ticket.");
    }

    if (action.type === "reopen") {
      if (!hasStaffRole(member)) throw new DeskRefusal("Only configured staff can reopen tickets.");
      const reopened = await reopenTicket(guild, ticket, member);
      return `Ticket #${reopened.id} is open again in a new channel.`;
    }

    if (ticket.status !== "open" || !ticket.channelId) throw new DeskRefusal("This ticket is closed.");
    const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) throw new DeskRefusal("The ticket channel no longer exists.");

    if (action.type === "reply") return this.reply(ticket, channel, member, action.text);
    if (action.type === "close") {
      if (!hasStaffRole(member)) throw new DeskRefusal("Only configured staff can close tickets.");
      const closed = await closeTicket(channel, member);
      if (!closed) throw new DeskRefusal("This ticket is already closed.");
      await channel.delete(`Ticket #${ticket.id} closed from the dashboard by ${member.user.tag}`)
        .catch((error: unknown) => this.log.warn(`Ticket #${ticket.id} closed, but its channel could not be deleted: ${error instanceof Error ? error.message : String(error)}`));
      return `Ticket #${ticket.id} is closed.`;
    }
    if (!hasStaffRole(member)) throw new DeskRefusal("Only configured staff can claim tickets.");
    const updated = action.type === "claim" ? await this.client.tickets!.claim(ticket.id, member.id) : await this.client.tickets!.unclaim(ticket.id, member.id);
    if (!updated) throw new DeskRefusal(action.type === "claim" ? "Another staff member has already claimed this ticket." : "Only the staff member who claimed it can release it.");
    if (updated.ticketMessageId) await channel.messages.edit(updated.ticketMessageId, { components: [buildTicketCard(updated)], allowedMentions: { parse: [] } }).catch(() => undefined);
    if (action.type === "claim") await this.answered(updated, channel);
    return action.type === "claim" ? `You are now handling ticket #${ticket.id}.` : `You released ticket #${ticket.id}.`;
  }

  private async reply(ticket: TicketRecord, channel: TextChannel, member: GuildMember, text: string | null): Promise<string> {
    const body = text?.trim();
    if (!body) throw new DeskRefusal("Write a message first.");
    await channel.send({
      content: `-# 🖥️ **${escapeDiscordText(member.displayName)}** · via the dashboard\n${body}`.slice(0, 2_000),
      allowedMentions: { parse: [], users: [ticket.openerId] },
    });
    // The bot posted it, so tell the ticket helper and the answer timer that a person replied.
    await this.answered(ticket, channel);
    return "Sent.";
  }

  private async answered(ticket: TicketRecord, channel: TextChannel): Promise<void> {
    await this.client.ticketAssistant?.onClaimed(ticket, channel).catch(() => undefined);
    await this.client.ticketWaits?.onClaimed(channel.id).catch(() => undefined);
  }
}

export { TicketDeskService };
