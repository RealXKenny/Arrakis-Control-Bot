import type { Client, Message } from "discord.js";

import { ticketCategoryRole, type TicketRoutingConfig } from "../../../infrastructure/config/ticketRouting.js";
import type { TicketWaitStorage, WaitingChannel, WaitingTicket } from "../../../infrastructure/database/tickets/TicketWaitRepository.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";

/**
 * Ticket answer timers (#77).
 *
 * Every new ticket starts a timer in `bot_ticket_waits`. The first message from staff in the ticket (a member with a
 * staff role or the ticket category's role, not the member who opened it) or a claim stops it. With
 * `TICKET_WAIT_ALERT_MINUTES` on, a minute timer on shard 0 flags each ticket that waited longer than that once, in
 * `TICKET_WAIT_ALERT_CHANNEL_ID`, pinging the category's staff role when one is set.
 *
 * Flagging is claimed in PostgreSQL before the post (see `claimOverdue`), so a restart or a second process never posts
 * the same alert twice; the cost is that an alert whose post fails (missing permissions, deleted channel) is logged
 * and not retried, which is the safer side for a staff ping.
 */

/** How often overdue tickets are looked for. Alerts are at most this late. */
const POLL_INTERVAL_MS = 60_000;
/** Alerts per pass, so a long outage doesn't flood the staff channel in one minute. */
const MAX_ALERTS_PER_PASS = 10;

interface TicketWaitLog {
  info(message: string): void;
  warn(message: string): void;
}

/** Where alerts are posted; Discord in production, a fake in tests. */
interface TicketWaitPoster {
  post(channelId: string, content: string, roleIds: string[]): Promise<void>;
  /** False on shards other than 0, which leave the timer to shard 0. */
  runsTimer(): boolean;
}

/** "45 minutes", "2 hours 5 minutes", "3 days 4 hours". */
function describeWait(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  const unit = (value: number, name: string) => `${value} ${name}${value === 1 ? "" : "s"}`;
  if (minutes < 60) return unit(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${unit(hours, "hour")} ${unit(minutes % 60, "minute")}` : unit(hours, "hour");
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${unit(days, "day")} ${unit(hours % 24, "hour")}` : unit(days, "day");
}

/** The staff-channel line for one overdue ticket. The role ping comes first so it shows in the notification. */
function buildWaitAlert(ticket: WaitingTicket, roleId: string | undefined, now: number): string {
  const ping = roleId ? `<@&${roleId}> ` : "";
  return truncateDiscordText(`${ping}Ticket #${ticket.ticketId} (${ticket.label}) has waited ${describeWait(now - ticket.openedAt.getTime())} without a staff reply: <#${ticket.channelId}>`, 2_000);
}

class TicketWaitService {
  /** Waiting ticket channels by channel ID, so other messages are ignored without a database call. */
  private readonly waiting = new Map<string, WaitingChannel>();
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private stopped = false;

  public constructor(
    public readonly config: TicketRoutingConfig,
    private readonly store: TicketWaitStorage,
    private readonly poster: TicketWaitPoster,
    private readonly log: TicketWaitLog,
    private readonly now: () => number = Date.now,
  ) {}

  public async initialize(): Promise<void> {
    await this.store.initialize();
    for (const entry of await this.store.waitingChannels()) this.waiting.set(entry.channelId, entry);
    if (this.waiting.size > 0) this.log.info(`Watching ${this.waiting.size} ticket(s) still waiting for staff.`);
  }

  /** Starts the overdue check on shard 0 when wait alerts are on. */
  public start(): void {
    if (this.timer || this.stopped || !this.config.waitAlert || !this.poster.runsTimer()) return;
    const tick = () => void this.checkOverdue().catch((error: unknown) => this.log.warn(`Ticket wait alerts failed: ${error instanceof Error ? error.message : String(error)}`));
    this.timer = setInterval(tick, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.waiting.clear();
  }

  /** Starts the timer for a ticket that was just created. */
  public async track(ticket: { id: number; guildId: string; openerId: string; createdAt?: Date }, channelId: string, category: string): Promise<void> {
    if (this.stopped) return;
    await this.store.track({ ticketId: ticket.id, guildId: ticket.guildId, channelId, category, openedAt: ticket.createdAt ?? new Date(this.now()) });
    this.waiting.set(channelId, { channelId, openerId: ticket.openerId, category });
  }

  /** A message in a waiting ticket: staff speaking stops the timer. */
  public async handleMessage(message: Message): Promise<void> {
    const entry = this.waiting.get(message.channelId);
    if (!entry || this.stopped || !message.inGuild() || message.author.bot || message.webhookId || message.system) return;
    if (message.author.id === entry.openerId) return;
    const member = message.member;
    const roleId = ticketCategoryRole(this.config, entry.category);
    const isCategoryStaff = Boolean(roleId && member?.roles.cache.has(roleId));
    if (!isCategoryStaff && !hasStaffRole(member)) return;
    await this.answered(message.channelId);
  }

  /** Staff claimed the ticket. */
  public async onClaimed(channelId: string): Promise<void> {
    if (this.waiting.has(channelId)) await this.answered(channelId);
  }

  /** The ticket closed: its timer is moot (the queries skip closed tickets too). */
  public onClosed(channelId: string): void {
    this.waiting.delete(channelId);
  }

  /** One pass of the overdue check; public for tests. */
  public async checkOverdue(): Promise<number> {
    const alert = this.config.waitAlert;
    if (!alert || this.running || this.stopped) return 0;
    this.running = true;
    try {
      const now = this.now();
      const overdue = await this.store.claimOverdue(new Date(now - alert.minutes * 60_000), MAX_ALERTS_PER_PASS);
      for (const ticket of overdue) {
        const roleId = ticketCategoryRole(this.config, ticket.category);
        await this.poster.post(alert.channelId, buildWaitAlert(ticket, roleId, now), roleId ? [roleId] : [])
          .catch((error: unknown) => this.log.warn(`Ticket #${ticket.ticketId}: unable to post the wait alert: ${error instanceof Error ? error.message : String(error)}`));
      }
      return overdue.length;
    } finally {
      this.running = false;
    }
  }

  private async answered(channelId: string): Promise<void> {
    // Forget first, so a burst of staff messages makes one database call, not one each.
    this.waiting.delete(channelId);
    await this.store.markAnswered(channelId, new Date(this.now()));
  }
}

/** Posts alerts with discord.js. Only the configured role can be pinged. */
function discordTicketWaitPoster(client: Client): TicketWaitPoster {
  return {
    async post(channelId, content, roleIds) {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable()) throw new Error(`channel ${channelId} is not a text channel the bot can post in`);
      await channel.send({ content, allowedMentions: { parse: [], roles: roleIds } });
    },
    runsTimer: () => !client.shard || client.shard.ids.includes(0),
  };
}

export { TicketWaitService, buildWaitAlert, describeWait, discordTicketWaitPoster, type TicketWaitPoster };
