import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, type Message, type TextChannel } from "discord.js";

import type { ChatTurn } from "../../../infrastructure/ai/LocalLanguageModel.js";
import type { TicketAssistantConfig } from "../../../infrastructure/config/ticketAssistant.js";
import type { TicketRecord, TicketRepository } from "../../../infrastructure/database/tickets/TicketRepository.js";
import { getConfiguredStaffRoleIds } from "../../../support/access/staffAccess.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { buildTicketCard, ticketStaffRole } from "../ticketService.js";
import { decideTicketReply, type HandoffReason, type TicketAdvisor } from "./ticketAssistantBrain.js";

/**
 * The AI ticket helper in Discord. When a ticket opens it answers the member's form first; it
 * keeps answering the member's messages until it can't help, the member asks for a person
 * (in words or with the Talk to staff button), it has given its last answer, or staff speak or
 * claim the ticket. Then it pings staff once (unless staff are already there), marks the ticket
 * as waiting for staff and never answers in that ticket again, even after a restart.
 */

type TicketStore = Pick<TicketRepository, "findById" | "listAssistantActive" | "startAssistant" | "recordAssistantReply" | "handOff">;

interface TicketAssistantLog {
  info(message: string): void;
  warn(message: string): void;
}

interface TicketMemory {
  history: ChatTurn[];
  usedEntryIds: Set<string>;
}

/** Discord shows "typing…" for about 10 seconds per call. */
const TYPING_REFRESH_MS = 8_000;
const MAX_HISTORY_TURNS = 6;
const HANDOFF_BUTTON_PREFIX = "ticket-assistant:handoff:";

const HANDOFF_TEXT: Readonly<Record<HandoffReason | "staff-joined", { member: string; staff: string }>> = Object.freeze({
  "member-asked": { member: "No problem, I've passed your ticket to the staff team.", staff: "The member asked for a person." },
  unsure: { member: "This one needs a person, so I've passed your ticket to the staff team.", staff: "The helper couldn't answer this with confidence." },
  limit: { member: "I've passed your ticket to the staff team so a person can take it from here.", staff: "The helper gave its last answer and the member still needs help." },
  "staff-joined": { member: "", staff: "A staff member joined the ticket." },
});

class TicketAssistantService {
  /** Ticket channels the helper still answers in, by channel ID. Every other message is ignored without a database call. */
  private readonly active = new Map<string, number>();
  private readonly memory = new Map<number, TicketMemory>();
  /** One answer at a time per ticket, so two quick messages never get crossed answers. */
  private readonly queues = new Map<number, Promise<void>>();
  private stopped = false;

  public constructor(
    public readonly config: TicketAssistantConfig,
    private readonly store: TicketStore,
    private readonly advisor: () => TicketAdvisor | undefined,
    private readonly log: TicketAssistantLog,
    private readonly now: () => number = Date.now,
  ) {}

  public async initialize(): Promise<void> {
    const tickets = await this.store.listAssistantActive();
    for (const ticket of tickets) if (ticket.channelId) this.active.set(ticket.channelId, ticket.id);
    if (tickets.length > 0) this.log.info(`Ticket helper resumed in ${tickets.length} open ticket(s).`);
  }

  public stop(): void {
    this.stopped = true;
    this.active.clear();
  }

  /** True while the helper answers in this channel. */
  public isActive(channelId: string): boolean {
    return this.active.has(channelId);
  }

  /** True when the helper will answer this new ticket first (and so pings staff itself only if it can't help). */
  public willAnswer(ticket: Pick<TicketRecord, "category">): boolean {
    return !this.stopped && !this.config.staffOnlyCategories.includes(ticket.category);
  }

  /** Answers a ticket's form right after the ticket channel is created. */
  public async onTicketCreated(ticket: TicketRecord, channel: TextChannel): Promise<void> {
    if (!this.willAnswer(ticket)) return;
    const started = await this.store.startAssistant(ticket.id);
    if (!started || !started.channelId) return;
    this.active.set(started.channelId, started.id);
    await this.enqueue(started.id, () => this.respond(started, channel, undefined, channel.guild.members.cache.get(started.openerId)?.displayName ?? "the member"));
  }

  public async handleMessage(message: Message): Promise<void> {
    if (this.stopped || !message.inGuild() || message.author.bot || message.webhookId || message.system) return;
    const ticketId = this.active.get(message.channelId);
    if (ticketId === undefined || message.channel.type !== ChannelType.GuildText) return;
    const channel = message.channel;

    const ticket = await this.store.findById(ticketId);
    if (!ticket || ticket.status !== "open" || ticket.assistantState !== "active" || ticket.channelId !== message.channelId) {
      this.forget(message.channelId, ticketId);
      return;
    }
    // Only staff and the member can see a ticket: anyone else talking is staff taking over.
    if (message.author.id !== ticket.openerId) {
      await this.handOff(ticket, channel, "staff-joined");
      return;
    }
    if (!message.content.trim()) return;
    await this.enqueue(ticket.id, () => this.respond(ticket, channel, message, message.member?.displayName ?? message.author.displayName));
  }

  /** Staff claimed the ticket: the helper steps back without pinging anyone. */
  public async onClaimed(ticket: TicketRecord, channel: TextChannel): Promise<void> {
    if (!this.active.has(channel.id)) return;
    await this.handOff(ticket, channel, "staff-joined");
  }

  /** The Talk to staff button. Only the member or staff may press it. */
  public async requestStaff(ticketId: number, userId: string, isStaff: boolean, channel: TextChannel): Promise<"handed-off" | "not-allowed" | "already"> {
    const ticket = await this.store.findById(ticketId);
    if (!ticket || ticket.status !== "open" || ticket.channelId !== channel.id || ticket.assistantState !== "active") return "already";
    if (ticket.openerId !== userId && !isStaff) return "not-allowed";
    return (await this.handOff(ticket, channel, ticket.openerId === userId ? "member-asked" : "staff-joined")) ? "handed-off" : "already";
  }

  public onTicketClosed(channelId: string): void {
    const ticketId = this.active.get(channelId);
    if (ticketId !== undefined) this.forget(channelId, ticketId);
  }

  private async respond(ticket: TicketRecord, channel: TextChannel, message: Message | undefined, displayName: string): Promise<void> {
    if (!this.active.has(channel.id)) return;
    const latest = message ? await this.store.findById(ticket.id) : ticket;
    if (!latest || latest.assistantState !== "active") return this.forget(channel.id, ticket.id);

    const typing = (): void => void channel.sendTyping().catch(() => undefined);
    typing();
    const keepTyping = setInterval(typing, TYPING_REFRESH_MS);
    const memory = this.memoryFor(ticket.id);
    const decision = await decideTicketReply({
      ticket: latest,
      guildId: channel.guildId,
      serverName: channel.guild.name,
      displayName,
      text: message?.content,
      history: memory.history,
      repliesSoFar: latest.assistantReplies,
      maxReplies: this.config.maxReplies,
      usedEntryIds: memory.usedEntryIds,
      now: this.now(),
    }, this.advisor() ?? { search: () => Promise.resolve([]) }).finally(() => clearInterval(keepTyping));

    if (!this.active.has(channel.id)) return;
    if (decision.kind === "handoff") {
      await this.handOff(latest, channel, decision.reason);
      return;
    }
    const counted = await this.store.recordAssistantReply(ticket.id);
    if (!counted) return this.forget(channel.id, ticket.id);
    const left = this.config.maxReplies - counted.assistantReplies;
    const footer = `-# Automatic answer from the ticket helper. Press **Talk to staff** any time to get a person${left <= 0 ? "; if this didn't solve it, I'll pass you to staff next" : ""}.`;
    const payload = {
      content: truncateDiscordText(`${decision.content}\n${footer}`, 2_000),
      components: [new ActionRowBuilder<ButtonBuilder>().setComponents(
        new ButtonBuilder().setCustomId(`${HANDOFF_BUTTON_PREFIX}${ticket.id}`).setLabel("Talk to staff").setEmoji("🙋").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("ticket-close").setLabel("Solved, close ticket").setEmoji("✅").setStyle(ButtonStyle.Success),
      )],
      allowedMentions: { parse: [] as never[], repliedUser: false },
    };
    if (message) await message.reply(payload);
    else await channel.send(payload);

    if (decision.usedEntryId) memory.usedEntryIds.add(decision.usedEntryId);
    memory.history.push({ user: message?.content.slice(0, 1_000) ?? `Ticket: ${ticket.subject}. ${ticket.description}`.slice(0, 1_000), bot: decision.content.slice(0, 1_000) });
    if (memory.history.length > MAX_HISTORY_TURNS) memory.history.shift();
  }

  /** Moves the ticket to staff once; true when this call did it. */
  private async handOff(ticket: TicketRecord, channel: TextChannel, reason: HandoffReason | "staff-joined"): Promise<boolean> {
    this.forget(channel.id, ticket.id);
    const text = HANDOFF_TEXT[reason];
    const handed = await this.store.handOff(ticket.id, text.staff);
    if (!handed) return false;
    this.log.info(`Ticket #${ticket.id} handed to staff: ${text.staff}`);

    // Show "waiting for staff" on the ticket card, and keep its claim buttons working.
    if (handed.ticketMessageId) {
      await channel.messages.edit(handed.ticketMessageId, { components: [buildTicketCard(handed)], allowedMentions: { parse: [] } })
        .catch((error: unknown) => this.log.warn(`Ticket #${ticket.id}: unable to update the ticket card: ${error instanceof Error ? error.message : String(error)}`));
    }
    if (reason === "staff-joined") return true;

    const roleIds = this.pingRoles(channel, ticket);
    const ping = roleIds.map((id) => `<@&${id}>`).join(" ");
    await channel.send({
      content: truncateDiscordText([
        `${text.member} A staff member will reply here as soon as they can, and I'll stay out of this ticket from now on.`,
        `${ping ? `${ping} ` : ""}**Ticket #${ticket.id} needs staff.** ${text.staff}`,
      ].join("\n"), 2_000),
      allowedMentions: { parse: [], roles: roleIds },
    }).catch((error: unknown) => this.log.warn(`Ticket #${ticket.id}: unable to post the hand-off: ${error instanceof Error ? error.message : String(error)}`));
    return true;
  }

  private pingRoles(channel: TextChannel, ticket: TicketRecord): string[] {
    // The ticket category's own staff role (#77) comes first: only the team for that kind of ticket is pinged.
    const categoryRole = ticketStaffRole(channel.client?.ticketRouting, ticket.category);
    if (categoryRole && channel.guild.roles.cache.has(categoryRole)) return [categoryRole];
    const configured = this.config.staffRoleIds.length > 0 ? [...this.config.staffRoleIds] : getConfiguredStaffRoleIds();
    return configured.filter((id) => channel.guild.roles.cache.has(id)).slice(0, 10);
  }

  private enqueue(ticketId: number, work: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(ticketId) ?? Promise.resolve();
    const next = previous.then(work).catch((error: unknown) => this.log.warn(`Ticket #${ticketId}: the helper couldn't answer: ${error instanceof Error ? error.message : String(error)}`));
    this.queues.set(ticketId, next);
    void next.finally(() => { if (this.queues.get(ticketId) === next) this.queues.delete(ticketId); });
    return next;
  }

  private memoryFor(ticketId: number): TicketMemory {
    let memory = this.memory.get(ticketId);
    if (!memory) {
      memory = { history: [], usedEntryIds: new Set() };
      this.memory.set(ticketId, memory);
    }
    return memory;
  }

  private forget(channelId: string, ticketId: number): void {
    this.active.delete(channelId);
    this.memory.delete(ticketId);
  }
}

function parseHandoffTicketId(customId: string): number | null {
  if (!customId.startsWith(HANDOFF_BUTTON_PREFIX)) return null;
  const id = Number(customId.slice(HANDOFF_BUTTON_PREFIX.length));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export { HANDOFF_BUTTON_PREFIX, TicketAssistantService, parseHandoffTicketId };
export type { TicketAssistantLog, TicketStore };
