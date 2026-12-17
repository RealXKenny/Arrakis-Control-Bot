import { ChannelType, DiscordjsError, DiscordAPIError, GuildScheduledEventEntityType, GuildScheduledEventStatus, escapeMarkdown, type Client } from "discord.js";

import type { EventVoiceChannelsConfig } from "../../../infrastructure/config/eventVoiceChannels.js";
import type { EventVoiceChannel, EventVoiceChannelStorage } from "../../../infrastructure/database/events/EventVoiceChannelRepository.js";

const TICK_MS = 60_000;
/** The channel opens this long before the event starts (#52 acceptance: 10 minutes). */
const OPEN_BEFORE_MS = 10 * 60_000;
/** Once the event is over, the channel goes after it has been empty this long (#52 acceptance: 15 minutes). */
const EMPTY_FOR_MS = 15 * 60_000;
/** After Discord refuses to create a channel (permissions, channel limit), wait this long before trying again. */
const CREATE_RETRY_MS = 10 * 60_000;
/** Discord's "Unknown Channel": the channel was deleted. */
const UNKNOWN_CHANNEL = 10_003;
const FALLBACK_NAME = "Community event";

/** A Discord scheduled event as the service needs it. The dashboard mirrors its community events into these. */
interface EventInfo {
  id: string;
  name: string;
  status: "scheduled" | "active" | "completed" | "canceled";
  startsAt: number;
  endsAt: number | null;
  /** Only "somewhere else" events get a channel: voice and stage events already have one. */
  external: boolean;
}

/** Before the opening window, during it, or over (ended, cancelled, deleted, or past its end time). */
type EventPhase = "early" | "open" | "over";

function eventPhase(event: EventInfo | null, now: number): EventPhase {
  if (!event || event.status === "completed" || event.status === "canceled") return "over";
  if (event.endsAt !== null && event.endsAt <= now) return "over";
  return event.startsAt - OPEN_BEFORE_MS <= now ? "open" : "early";
}

/** Discord channel names are 1 to 100 characters. */
function channelName(eventName: string): string {
  return eventName.replace(/\s+/g, " ").trim().slice(0, 100) || FALLBACK_NAME;
}

/** One event voice channel on Discord. */
interface EventChannelHandle {
  name: string;
  /** True while at least one person (not a bot) is in the channel. */
  occupied: boolean;
  rename(name: string): Promise<void>;
  delete(reason: string): Promise<void>;
}

interface EventVoiceDeps {
  guildIds(): string[];
  /** Scheduled and running events. Throws when Discord can't list them, so a failed read never looks like "all over". */
  events(guildId: string): Promise<EventInfo[]>;
  /** Creates the voice channel and returns its id. */
  createChannel(guildId: string, name: string, categoryId: string | undefined): Promise<string>;
  /** The channel, or null when it was deleted. Throws on any other failure, so a hiccup never counts as deleted. */
  channel(guildId: string, channelId: string): Promise<EventChannelHandle | null>;
  isReady(): boolean;
}

interface EventVoiceLog {
  info(message: string): void;
  warn(message: string, error?: unknown): void;
}

/**
 * Event voice channels (#52). Once a minute, for each server:
 * - an "external" scheduled event (the kind the dashboard creates for its community events) gets a voice channel named
 *   after it from 10 minutes before it starts, created in `EVENT_VOICE_CATEGORY_ID` so it takes that category's
 *   permissions;
 * - a renamed event renames its channel;
 * - once the event is over (ended, cancelled, deleted or past its end time), the channel is removed after it has been
 *   empty of people for 15 minutes. Anyone joining restarts the count. An event moved to a later start counts the same
 *   way, and a new channel opens 10 minutes before the new start.
 * Rows are claimed in PostgreSQL before a channel is created, so a restart never opens two channels for one event. A
 * channel staff delete by hand is not opened again for that event.
 */
class EventVoiceChannelService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  /** Guild id -> when creating channels may be tried again after Discord refused. */
  private readonly retryAt = new Map<string, number>();

  public constructor(
    private readonly config: EventVoiceChannelsConfig,
    private readonly storage: EventVoiceChannelStorage,
    private readonly deps: EventVoiceDeps,
    private readonly log: EventVoiceLog,
    private readonly now: () => number = Date.now,
  ) {}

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

  /** One pass over every server. Runs one at a time; a pass still running when the next is due skips it. */
  public async tick(): Promise<void> {
    if (this.busy || !this.deps.isReady()) return;
    this.busy = true;
    try {
      const guildIds = this.deps.guildIds();
      const records = await this.storage.list(guildIds);
      for (const guildId of guildIds) {
        await this.syncGuild(guildId, records.filter((record) => record.guildId === guildId))
          .catch((error: unknown) => this.log.warn(`Event voice channels in server ${guildId} could not be updated; will retry.`, error));
      }
    } catch (error: unknown) {
      this.log.warn("Unable to read event voice channels; will retry.", error);
    } finally {
      this.busy = false;
    }
  }

  private async syncGuild(guildId: string, records: EventVoiceChannel[]): Promise<void> {
    const events = await this.deps.events(guildId);
    const byId = new Map(events.map((event) => [event.id, event]));
    const now = this.now();
    for (const record of records) {
      await this.step(record, byId.get(record.eventId) ?? null, now)
        .catch((error: unknown) => this.log.warn(`Event voice channel for event ${record.eventId} could not be updated; will retry.`, error));
    }
    const known = new Set(records.map((record) => record.eventId));
    for (const event of events) {
      if (!event.external || known.has(event.id) || eventPhase(event, now) !== "open") continue;
      if ((this.retryAt.get(guildId) ?? 0) > now) return;
      await this.open(guildId, event);
    }
  }

  /** Claims the event, then creates its channel. A refused create gives the claim back and pauses the server. */
  private async open(guildId: string, event: EventInfo): Promise<void> {
    if (!(await this.storage.claim(guildId, event.id))) return;
    let channelId: string;
    try {
      channelId = await this.deps.createChannel(guildId, channelName(event.name), this.config.categoryId);
    } catch (error: unknown) {
      this.retryAt.set(guildId, this.now() + CREATE_RETRY_MS);
      await this.storage.remove(guildId, event.id);
      this.log.warn(`Unable to create a voice channel for event ${event.id}; trying again in 10 minutes. Check that the bot has Manage Channels.`, error);
      return;
    }
    await this.storage.setChannel(guildId, event.id, channelId);
    this.log.info(`Opened voice channel ${channelId} for event ${event.id}.`);
  }

  private async step(record: EventVoiceChannel, event: EventInfo | null, now: number): Promise<void> {
    const phase = eventPhase(event, now);
    // A claim without a channel at the start of a pass is left over from a run that stopped mid-create (a pass fills
    // in or gives back its own claims before it ends). Give it back so the event can be opened again.
    if (record.channelId === null) {
      await this.storage.remove(record.guildId, record.eventId);
      return;
    }
    if (record.closed) {
      if (phase === "over") await this.storage.remove(record.guildId, record.eventId);
      return;
    }
    const channel = await this.deps.channel(record.guildId, record.channelId);
    if (!channel) {
      // Deleted by hand. While the event runs, remember that so it isn't opened again; afterwards forget the event.
      if (phase === "over") await this.storage.remove(record.guildId, record.eventId);
      else await this.storage.close(record.guildId, record.eventId);
      return;
    }
    if (phase === "open" && event) {
      if (record.emptySince) await this.storage.setEmptySince(record.guildId, record.eventId, null);
      const name = channelName(event.name);
      if (channel.name !== name) await channel.rename(name).catch((error: unknown) => this.log.warn(`Unable to rename the voice channel of event ${event.id}.`, error));
      return;
    }
    if (channel.occupied) {
      if (record.emptySince) await this.storage.setEmptySince(record.guildId, record.eventId, null);
      return;
    }
    if (!record.emptySince) {
      await this.storage.setEmptySince(record.guildId, record.eventId, new Date(now));
      return;
    }
    if (now - record.emptySince.getTime() < EMPTY_FOR_MS) return;
    await channel.delete("The event is over and the channel has been empty for 15 minutes");
    await this.storage.remove(record.guildId, record.eventId);
    this.log.info(`Removed voice channel ${record.channelId} of event ${record.eventId}.`);
  }
}

const STATUS: Record<number, EventInfo["status"]> = {
  [GuildScheduledEventStatus.Scheduled]: "scheduled",
  [GuildScheduledEventStatus.Active]: "active",
  [GuildScheduledEventStatus.Completed]: "completed",
  [GuildScheduledEventStatus.Canceled]: "canceled",
};

function isUnknownChannel(error: unknown): boolean {
  return (error instanceof DiscordAPIError && error.code === UNKNOWN_CHANNEL) || (error instanceof DiscordjsError && error.code === "GuildChannelUnowned");
}

/** The Discord side: the server's scheduled events and the voice channels the bot made for them. */
function discordEventVoiceDeps(client: Client): EventVoiceDeps {
  const guild = (guildId: string) => {
    const found = client.guilds.cache.get(guildId);
    if (!found) throw new Error(`Server ${guildId} is not available.`);
    return found;
  };
  return {
    guildIds: () => [...client.guilds.cache.keys()],
    async events(guildId) {
      const events = await guild(guildId).scheduledEvents.fetch();
      return [...events.values()].map((event) => ({
        id: event.id,
        name: event.name,
        status: STATUS[event.status] ?? "completed",
        startsAt: event.scheduledStartTimestamp ?? 0,
        endsAt: event.scheduledEndTimestamp,
        external: event.entityType === GuildScheduledEventEntityType.External,
      }));
    },
    async createChannel(guildId, name, categoryId) {
      const channel = await guild(guildId).channels.create({ name, type: ChannelType.GuildVoice, parent: categoryId, reason: "Voice channel for a community event" });
      // The voice channel's own text chat says what it is for. Not essential: a refused message keeps the channel.
      await channel.send({
        content: `This voice channel is for **${escapeMarkdown(name)}**. It is removed 15 minutes after the event ends and everyone has left.`,
        allowedMentions: { parse: [] },
      }).catch(() => undefined);
      return channel.id;
    },
    async channel(guildId, channelId) {
      const channel = await guild(guildId).channels.fetch(channelId).catch((error: unknown) => {
        if (isUnknownChannel(error)) return null;
        throw error;
      });
      if (!channel || channel.type !== ChannelType.GuildVoice) return null;
      return {
        name: channel.name,
        occupied: channel.members.some((member) => !member.user.bot),
        rename: async (name) => { await channel.setName(name, "The community event was renamed"); },
        delete: async (reason) => { await channel.delete(reason); },
      };
    },
    isReady: () => client.isReady(),
  };
}

export { EMPTY_FOR_MS, EventVoiceChannelService, OPEN_BEFORE_MS, channelName, discordEventVoiceDeps, eventPhase, type EventChannelHandle, type EventInfo, type EventVoiceDeps };
