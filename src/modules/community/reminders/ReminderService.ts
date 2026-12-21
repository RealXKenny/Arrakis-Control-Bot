import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type Client } from "discord.js";
import type { NewReminder, Reminder, ReminderStorage } from "../../../infrastructure/database/reminders/ReminderRepository.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";

const POLL_INTERVAL_MS = 30_000;
const CLAIM_BATCH = 25;
const LATE_AFTER_MS = 2 * 60_000;
const MAX_PENDING_PER_MEMBER = 25;

const SNOOZE_PREFIX = "reminder-snooze:";
const SNOOZE_MINUTES = [10, 60] as const;

/**
 * Snooze buttons for a delivered reminder. Only the member it belongs to can use them. A direct message has no
 * server, so its buttons also carry the server the reminder belongs to.
 */
function snoozeButtons(userId: string, dmGuildId?: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(SNOOZE_MINUTES.map((minutes) => new ButtonBuilder()
    .setCustomId(`${SNOOZE_PREFIX}${minutes}:${userId}${dmGuildId ? `:${dmGuildId}` : ""}`)
    .setLabel(minutes < 60 ? `Snooze ${minutes} min` : `Snooze ${minutes / 60} h`)
    .setEmoji("💤")
    .setStyle(ButtonStyle.Secondary)));
}

function parseSnoozeId(customId: string): { minutes: number; userId: string; guildId?: string } | null {
  const match = /^reminder-snooze:(\d{1,4}):(\d{17,20})(?::(\d{17,20}))?$/.exec(customId);
  if (!match) return null;
  const minutes = Number(match[1]);
  if (!(SNOOZE_MINUTES as readonly number[]).includes(minutes)) return null;
  return match[3] ? { minutes, userId: match[2], guildId: match[3] } : { minutes, userId: match[2] };
}

/** The reminder text from a delivered reminder message (its quoted lines). */
function reminderTextFrom(content: string): string {
  return content.split("\n").filter((line) => line.startsWith("> ")).map((line) => line.slice(2)).join("\n").trim();
}

interface ReminderLog { error(message: string, error?: unknown): void }

class ReminderLimitError extends Error {
  public constructor() {
    super(`You already have ${MAX_PENDING_PER_MEMBER} reminders waiting. Cancel one with /remind cancel first.`);
    this.name = "ReminderLimitError";
  }
}

function formatReminder(reminder: Reminder, now: number): string {
  const created = Math.floor(reminder.createdAt.getTime() / 1000);
  const late = now - reminder.dueAt.getTime() > LATE_AFTER_MS ? `\n-# This was due <t:${Math.floor(reminder.dueAt.getTime() / 1000)}:R>; the bot was offline then.` : "";
  return `⏰ <@${reminder.userId}>, you asked me <t:${created}:R> to remind you:\n> ${reminder.text.replace(/\n/g, "\n> ")}${late}`;
}

/** Stores member reminders in PostgreSQL and delivers them from the shard that holds the guild. */
class ReminderService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(private readonly client: Client, private readonly storage: ReminderStorage, private readonly log: ReminderLog, private readonly now: () => number = Date.now) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    const tick = (): void => { void this.deliverDue(); };
    tick();
    this.timer = setInterval(tick, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public async create(reminder: NewReminder): Promise<Reminder> {
    if (await this.storage.countPending(reminder.guildId, reminder.userId) >= MAX_PENDING_PER_MEMBER) throw new ReminderLimitError();
    return this.storage.create(reminder);
  }

  public list(guildId: string, userId: string): Promise<Reminder[]> {
    return this.storage.listPending(guildId, userId, MAX_PENDING_PER_MEMBER);
  }

  public cancel(guildId: string, userId: string, id: number): Promise<boolean> {
    return this.storage.cancel(guildId, userId, id);
  }

  /** Cancels every waiting reminder a member has in a server. Returns how many were removed. */
  public cancelAll(guildId: string, userId: string): Promise<number> {
    return this.storage.cancelAll(guildId, userId);
  }

  /** Claims due reminders for the guilds on this shard and sends each one. Returns how many were delivered. */
  public async deliverDue(): Promise<number> {
    if (this.busy || !this.client.isReady()) return 0;
    this.busy = true;
    let delivered = 0;
    try {
      const guildIds = [...this.client.guilds.cache.keys()];
      const due = await this.storage.claimDue(guildIds, new Date(this.now()), CLAIM_BATCH);
      for (const reminder of due) {
        if (await this.deliver(reminder)) delivered += 1;
      }
    } catch (error: unknown) {
      this.log.error("Unable to check for due reminders; will retry.", error);
    } finally {
      this.busy = false;
    }
    return delivered;
  }

  private async deliver(reminder: Reminder): Promise<boolean> {
    const content = formatReminder(reminder, this.now());
    if (!reminder.private) {
      try {
        const channel = await this.client.channels.fetch(reminder.channelId);
        if (channel?.isSendable()) {
          await channel.send({ content, components: [snoozeButtons(reminder.userId)], allowedMentions: { parse: [], users: [reminder.userId] } });
          return true;
        }
      } catch {
        // The channel is gone or the bot can't post there; fall back to a direct message.
      }
    }
    try {
      const user = await this.client.users.fetch(reminder.userId);
      await sendMemberDm(this.client, user, { content, components: [snoozeButtons(reminder.userId, reminder.guildId)], allowedMentions: { parse: [] } });
      return true;
    } catch (error: unknown) {
      this.log.error(`Unable to deliver reminder ${reminder.id} to ${reminder.userId} (channel and direct message both failed).`, error);
      // Closed DMs (#116): a quiet mention in the notice channel, which never repeats the reminder's own text.
      await this.client.dmFallback?.afterDmFailure(reminder.userId, "reminder", error);
      return false;
    }
  }
}

export { MAX_PENDING_PER_MEMBER, ReminderLimitError, ReminderService, SNOOZE_PREFIX, formatReminder, parseSnoozeId, reminderTextFrom, snoozeButtons };
