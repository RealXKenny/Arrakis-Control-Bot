import type { Client } from "discord.js";
import type { NewReminder, Reminder, ReminderStorage } from "../../../infrastructure/database/reminders/ReminderRepository";

const POLL_INTERVAL_MS = 30_000;
const CLAIM_BATCH = 25;
const LATE_AFTER_MS = 2 * 60_000;
const MAX_PENDING_PER_MEMBER = 25;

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
          await channel.send({ content, allowedMentions: { parse: [], users: [reminder.userId] } });
          return true;
        }
      } catch {
        // The channel is gone or the bot can't post there; fall back to a direct message.
      }
    }
    try {
      const user = await this.client.users.fetch(reminder.userId);
      await user.send({ content, allowedMentions: { parse: [] } });
      return true;
    } catch (error: unknown) {
      this.log.error(`Unable to deliver reminder ${reminder.id} to ${reminder.userId} (channel and direct message both failed).`, error);
      return false;
    }
  }
}

export { MAX_PENDING_PER_MEMBER, ReminderLimitError, ReminderService, formatReminder };
