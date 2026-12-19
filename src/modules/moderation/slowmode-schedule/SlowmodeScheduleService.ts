import type { Client } from "discord.js";

import type { NewSlowmodeSchedule, SlowmodeSchedule, SlowmodeScheduleStorage } from "../../../infrastructure/database/moderation/SlowmodeScheduleRepository.js";
import { MAX_SCHEDULES_PER_GUILD, isWindowOpen, planSlowmodeStep } from "./slowmodeSchedulePolicy.js";

const TICK_MS = 60_000;
const REASON_ON = "Scheduled slow mode";
const REASON_OFF = "Scheduled slow mode ended";

/** One channel's slow mode, behind a small interface so the rules can be tested without Discord. */
interface SlowmodeChannelHandle {
  current: number;
  set(seconds: number, reason: string): Promise<void>;
}

interface SlowmodeScheduleDeps {
  /** The channel, or null when it is gone or the bot can't manage it. */
  channel(guildId: string, channelId: string): Promise<SlowmodeChannelHandle | null>;
  /** Guilds this shard holds. */
  guildIds(): string[];
  /** True while raid mode is on in the guild: raid mode owns slow mode then, and schedules wait. */
  raidActive(guildId: string): boolean;
  isReady(): boolean;
}

interface SlowmodeScheduleLog {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

class SlowmodeScheduleLimitError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "SlowmodeScheduleLimitError";
  }
}

/**
 * Scheduled slow mode (#107). Once a minute, the shard holding a server checks each of its schedules:
 * - when a window opens, the channel gets the schedule's delay unless it is already as slow or slower (then nothing is
 *   changed and nothing is put back later);
 * - when the window closes, the channel gets back the delay it had before, unless staff changed slow mode in the
 *   meantime (their setting is kept).
 * The applied flag and the previous delay are saved, so a restart mid-window still ends it on time. While raid mode is
 * on in a server, its schedules wait: raid mode changes slow mode itself and puts it back when it ends.
 */
class SlowmodeScheduleService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(private readonly storage: SlowmodeScheduleStorage, private readonly deps: SlowmodeScheduleDeps, private readonly log: SlowmodeScheduleLog, private readonly now: () => Date = () => new Date()) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    const tick = (): void => { void this.tick(); };
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public list(guildId: string): Promise<SlowmodeSchedule[]> {
    return this.storage.list(guildId);
  }

  /** Saves a schedule and applies it right away when its window is already open. */
  public async add(schedule: NewSlowmodeSchedule): Promise<SlowmodeSchedule> {
    if (await this.storage.count(schedule.guildId) >= MAX_SCHEDULES_PER_GUILD) {
      throw new SlowmodeScheduleLimitError(`This server already has ${MAX_SCHEDULES_PER_GUILD} slow mode schedules. Remove one first.`);
    }
    const saved = await this.storage.add(schedule);
    return (await this.step(saved)) ?? saved;
  }

  /** Removes a schedule. If it holds its channel now, the channel's previous slow mode is put back first. */
  public async remove(guildId: string, id: number): Promise<SlowmodeSchedule | null> {
    const removed = await this.storage.remove(guildId, id);
    if (removed?.applied) await this.release(removed).catch((error: unknown) => this.log.warn(`Unable to put back slow mode in channel ${removed.channelId}.`, error));
    return removed;
  }

  public async tick(): Promise<void> {
    if (this.busy || !this.deps.isReady()) return;
    this.busy = true;
    try {
      for (const schedule of await this.storage.listForGuilds(this.deps.guildIds())) {
        await this.step(schedule).catch((error: unknown) => this.log.warn(`Scheduled slow mode #${schedule.id} could not be updated; will retry.`, error));
      }
    } catch (error: unknown) {
      this.log.warn("Unable to read slow mode schedules; will retry.", error);
    } finally {
      this.busy = false;
    }
  }

  /** One schedule at one moment. Returns the schedule as saved afterwards, or null when nothing changed. */
  private async step(schedule: SlowmodeSchedule): Promise<SlowmodeSchedule | null> {
    if (this.deps.raidActive(schedule.guildId)) return null;
    const open = isWindowOpen(schedule, this.now());
    if (open === schedule.applied) return null;
    const channel = await this.deps.channel(schedule.guildId, schedule.channelId);
    if (!channel) {
      // A deleted or unmanageable channel: let go of it so the schedule doesn't keep trying to put something back.
      if (schedule.applied) await this.storage.setApplied(schedule.id, false, null);
      return null;
    }
    const step = planSlowmodeStep({ open, applied: schedule.applied, previous: schedule.previousSeconds, seconds: schedule.seconds, current: channel.current });
    switch (step.kind) {
      case "apply":
        await channel.set(schedule.seconds, REASON_ON);
        await this.storage.setApplied(schedule.id, true, step.previous);
        this.log.info(`Scheduled slow mode #${schedule.id} on: ${schedule.seconds}s in channel ${schedule.channelId}.`);
        return { ...schedule, applied: true, previousSeconds: step.previous };
      case "claim-without-change":
        await this.storage.setApplied(schedule.id, true, null);
        return { ...schedule, applied: true, previousSeconds: null };
      case "restore":
        await channel.set(step.to, REASON_OFF);
        await this.storage.setApplied(schedule.id, false, null);
        this.log.info(`Scheduled slow mode #${schedule.id} off in channel ${schedule.channelId}.`);
        return { ...schedule, applied: false, previousSeconds: null };
      case "release-without-change":
        await this.storage.setApplied(schedule.id, false, null);
        return { ...schedule, applied: false, previousSeconds: null };
      default:
        return null;
    }
  }

  private async release(schedule: SlowmodeSchedule): Promise<void> {
    const channel = await this.deps.channel(schedule.guildId, schedule.channelId);
    if (!channel) return;
    const step = planSlowmodeStep({ open: false, applied: true, previous: schedule.previousSeconds, seconds: schedule.seconds, current: channel.current });
    if (step.kind === "restore") await channel.set(step.to, REASON_OFF);
  }
}

/** The Discord side: text, news and forum channels the bot can manage in a guild this shard holds. */
function discordSlowmodeDeps(client: Client): SlowmodeScheduleDeps {
  return {
    async channel(guildId, channelId) {
      const guild = client.guilds.cache.get(guildId);
      const channel = await guild?.channels.fetch(channelId).catch(() => null);
      if (!channel || !("setRateLimitPerUser" in channel) || !channel.manageable) return null;
      return {
        current: channel.rateLimitPerUser ?? 0,
        set: async (seconds, reason) => { await channel.setRateLimitPerUser(seconds, reason); },
      };
    },
    guildIds: () => [...client.guilds.cache.keys()],
    raidActive: (guildId) => Boolean(client.raidMode?.status(guildId)),
    isReady: () => client.isReady(),
  };
}

export { SlowmodeScheduleLimitError, SlowmodeScheduleService, discordSlowmodeDeps, type SlowmodeChannelHandle, type SlowmodeScheduleDeps };
