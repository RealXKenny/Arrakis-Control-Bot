import { randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, escapeMarkdown, GatewayOpcodes, PermissionFlagsBits, type Client, type Guild, type Message, type VoiceState } from "discord.js";
import type { MusicVoiceMute } from "./MusicVoiceMute.js";
import type { LavalinkResponse, Player, Track } from "shoukaku";
import type { MusicQueueEntry as QueueEntry, MusicState, MusicStorage } from "../../infrastructure/database/music/MusicRepository.js";
import { LavalinkConnection } from "../../infrastructure/audio/LavalinkConnection.js";
import type { MusicConfig } from "../../infrastructure/config/music.js";
import { SOUND_PRESETS } from "./soundPresets.js";
import { loadedTracks, musicQuery, MusicUserError } from "./musicTracks.js";
import { MusicPanelPublisher } from "./musicPanel.js";
import { MusicNowPlayingPanel, NOW_PLAYING_MARKER } from "./MusicNowPlayingPanel.js";

import { MusicLyrics } from "./musicLyrics.js";
import { playbackProgress } from "./musicProgress.js";
import { SkipBallot, countedListeners } from "./musicSkipVotes.js";
import { scopedLogger, type Logger } from "../../client/logger.js";
import { createPanelBanner } from "../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";
import { sendMemberDm } from "../../shared/discord/memberDm.js";

export type MusicAction = "skip" | "pause" | "resume" | "stop" | "clear" | "volume" | "sound";

export interface MusicAuditSnapshot {
  available: boolean;
  connected: boolean;
  paused: boolean;
  volume: number;
  position: number;
  current?: {
    title: string;
    artist: string;
    requester: string;
    source: string;
    duration: number;
    uri?: string;
  };
  queue: Array<{ title: string; artist: string; requester: string }>;
}

export class MusicService {
  private readonly backend: LavalinkConnection;
  private readonly lyrics = new MusicLyrics();
  private readonly queue: QueueEntry[] = [];
  private current?: QueueEntry;
  private idleCurrent?: QueueEntry;
  private idleTracks: Track[] = [];
  private idleIndex = 0;
  private idleLoading?: Promise<void>;
  private paused = false;
  private volume: number;
  /** The picked sound preset (#216); kept until the bot restarts. */
  private sound = "off";
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private started = false;
  private stopped = false;
  private recovering = false;
  private retryAfter = 0;
  private restoringId?: string;
  /**
   * Set when `initialize` loaded a saved song or queue from the database (#60). The first recovery after start checks it
   * once against who is in the music channel, before rejoining, so a restart never plays to people who already left.
   */
  private restoreCheckPending = false;
  private resetConnection = false;
  private interruptionVersion = 0;
  private readonly panel: MusicPanelPublisher;
  private lastPanelWarning = 0;
  private position = 0;
  private progress?: { id: string; position: number; at: number };
  private initialized = false;
  private initialization?: Promise<void>;
  private checkpointTimer?: ReturnType<typeof setInterval>;
  private checkpointPending = false;
  private lastCheckpointWarning = 0;
  private pendingEnd?: { id: string };
  private lastAnnouncedId?: string;
  private lastProgressCardAt = 0;
  private announcements: Promise<void> = Promise.resolve();
  private readonly nowPlayingPanel: MusicNowPlayingPanel;
  private readonly logger: Logger;
  private joinFailures = 0;
  private lastJoinWarning = 0;
  private joinedOnce = false;
  private readonly skipBallot = new SkipBallot();

  public constructor(private readonly client: Client, public readonly config: MusicConfig, private readonly storage: MusicStorage, private readonly voiceMute?: MusicVoiceMute) {
    this.logger = scopedLogger(client.logger, "MUSIC");
    this.volume = config.volume;
    this.panel = new MusicPanelPublisher(client, config.requestChannelId, config.voiceChannelId);
    this.nowPlayingPanel = new MusicNowPlayingPanel(client, config.requestChannelId);
    this.backend = new LavalinkConnection(client, config, {
      ready: () => { this.capturePosition(); this.resetConnection = true; this.recover(); },
      started: (id) => { if (this.restoringId === id) this.restoringId = undefined; this.announceTrack(id); },
      ended: (id) => this.finish(id),
      failed: (id) => this.interrupted(id),
    });
  }

  public start(): void {
    if (this.started) return;
    this.started = true;
    this.voiceMute?.start();
    this.recover();
    this.checkpointTimer = setInterval(() => {
      if (this.checkpointPending || this.stopped || (!this.current && !this.idleCurrent) || !this.client.guilds.cache.has(this.config.guildId)) return;
      if (!this.current) {
        if (Date.now() - this.lastProgressCardAt >= 15_000) this.refreshSongCard();
        return;
      }
      this.checkpointPending = true;
      void this.serial(async () => {
        this.checkProgress();
        this.capturePosition();
        await this.commit(this.snapshot());
        if (Date.now() - this.lastProgressCardAt >= 15_000) this.refreshSongCard();
      }, true)
        .catch(() => {
          if (Date.now() - this.lastCheckpointWarning < 60_000) return;
          this.lastCheckpointWarning = Date.now();
          this.logger.warn("Music checkpoint failed; restart recovery will use the last saved position.");
        })
        .finally(() => { this.checkpointPending = false; });
    }, 5_000);
  }

  /** True when a Lavalink node is connected, for the dashboard's Service status. */
  public nodeAvailable(): boolean {
    return this.backend.available();
  }

  public initialize(): Promise<void> {
    if (!this.initialization) this.initialization = (async () => {
      await this.storage.initialize();
      await this.voiceMute?.initialize();
      const saved = await this.storage.load(this.config.guildId);
      if (saved) {
        this.restore(saved);
        this.restoringId = saved.current?.id;
        this.restoreCheckPending = Boolean(saved.current || saved.queue.length);
      }
      this.initialized = true;
    })().catch((error) => { this.initialization = undefined; throw error; });
    return this.initialization;
  }

  private snapshot(): MusicState {
    return { current: this.current, queue: [...this.queue], position: this.position, paused: this.paused, volume: this.volume };
  }
  private restore(state: MusicState): void {
    this.current = state.current;
    this.queue.splice(0, this.queue.length, ...state.queue);
    this.position = state.position;
    this.paused = state.paused;
    this.volume = state.volume;
  }
  private async commit(state: MusicState): Promise<void> {
    try { await this.storage.save(this.config.guildId, state); }
    catch { throw new MusicUserError("Music could not save to the database. Please try again; the change was not confirmed."); }
    this.restore(state);
  }
  private capturePosition(): void {
    const player = this.backend.player(this.config.guildId);
    if (!this.restoringId && !this.resetConnection && this.current && player?.track === this.current.track.encoded && Number.isFinite(player.position)) {
      this.position = Math.max(0, player.position);
    }
  }

  // Dev note: Silence is golden unless a track is supposed to be playing.
  private checkProgress(): void {
    if (!this.current || this.paused || this.resetConnection || this.recovering || Date.now() < this.retryAfter) {
      this.progress = undefined;
      return;
    }
    const player = this.backend.player(this.config.guildId);
    const position = player?.track === this.current.track.encoded && Number.isFinite(player.position) ? player.position : this.position;
    if (!this.progress || this.progress.id !== this.current.id || position > this.progress.position) {
      this.progress = { id: this.current.id, position, at: Date.now() };
      return;
    }
    if (Date.now() - this.progress.at >= 30_000) {
      this.interrupted(this.current.id);
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.checkpointTimer);
    try {
      await this.voiceMute?.stop();
      await this.chain.catch(() => undefined);
      await this.announcements;
      if (this.initialized && this.client.guilds.cache.has(this.config.guildId)) {
        this.capturePosition();
        if (this.current && !this.restoringId && !this.resetConnection) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const position = await Promise.race([
              this.backend.freezePosition(this.config.guildId, this.current.id),
              new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), 2_000); }),
            ]);
            if (position !== undefined) this.position = position;
          } catch {
            this.logger.warn("Could not capture the final Lavalink position; using the last known playback position.");
          } finally { clearTimeout(timer); }
        }
        await this.commit(this.snapshot());
      }
    }
    finally { await this.backend.close(this.config.guildId); }
  }

  public async publishPanel(): Promise<void> {
    await this.panel.publish();
    this.refreshSongCard();
    await this.announcements;
  }

  public async onVoiceState(oldState: VoiceState, newState: VoiceState): Promise<void> {
    const leftLounge = oldState.guild.id === this.config.guildId && oldState.channelId === this.config.voiceChannelId &&
      newState.channelId !== this.config.voiceChannelId;
    await Promise.all([
      this.voiceMute?.onVoiceState(oldState, newState),
      leftLounge ? this.serial(async () => {
        const queue = this.queue.filter((entry) => entry.requester !== oldState.id);
        if (this.current?.requester === oldState.id) {
          const player = this.backend.available() && !this.resetConnection && Date.now() >= this.retryAfter
            ? this.backend.player(this.config.guildId) : undefined;
          await this.advance(player, true, queue);
        } else if (queue.length !== this.queue.length) {
          await this.commit({ ...this.snapshot(), queue });
        } else return;
        this.refreshSongCard();
      }, true) : undefined,
    ]);
  }

  private async serial<T>(work: () => Promise<T>, internal = false): Promise<T> {
    if (this.stopped) throw new MusicUserError("Music is shutting down. Try again shortly.");
    if (!internal && this.pending >= 20) throw new MusicUserError("Music is busy processing requests. Try again shortly.");
    this.pending++;
    const task = this.chain.catch(() => undefined).then(async () => {
      if (this.stopped) throw new MusicUserError("Music is shutting down.");
      await this.initialize();
      return work();
    });
    this.chain = task;
    try { return await task; } finally { this.pending--; }
  }

  public async authorize(guild: Guild, channelId: string, userId: string, listener = true): Promise<void> {
    if (guild.id !== this.config.guildId || channelId !== this.config.requestChannelId) {
      throw new MusicUserError("Use the configured music request channel for music commands.");
    }
    if (listener) {
      const member = await guild.members.fetch(userId);
      if (member.voice.channelId !== this.config.voiceChannelId) throw new MusicUserError("Join the music voice channel before requesting songs or changing playback.");
    }
  }

  public async waitUntilReady(): Promise<void> {
    const deadline = Date.now() + 30_000;
    await this.initialize();
    while (!this.stopped) {
      if (this.backend.available() && Date.now() >= this.retryAfter) {
        try {
          await this.serial(async () => { await this.ensurePlayer(); }, true);
          return;
        } catch (error) {
          if (error instanceof MusicUserError && this.backend.available() && Date.now() >= this.retryAfter) throw error;
        }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(500, remaining)));
    }
    throw new MusicUserError(this.stopped ? "Music is shutting down. Try again shortly." :
      "Music is still reconnecting. Please try again in a moment.");
  }

  public async request(guild: Guild, channelId: string, userId: string, query: string): Promise<string> {
    const identifier = musicQuery(query, this.config.searchPrefix);
    return this.serial(async () => {
      await this.authorize(guild, channelId, userId);
      const player = await this.ensurePlayer();
      const requestedSearch = identifier.startsWith(`${this.config.searchPrefix}:`) ? query : undefined;
      const tracks = loadedTracks(await this.backend.resolve(identifier), requestedSearch);
      await this.authorize(guild, channelId, userId);
      return this.enqueueNow(player, userId, tracks);
    });
  }

  /**
   * Queues already-loaded tracks for a member, such as a saved playlist (#75), with the same channel, voice and queue
   * limit checks as a request. The whole list is refused when it doesn't fit, so nothing is half added.
   */
  public async enqueue(guild: Guild, channelId: string, userId: string, tracks: readonly Track[]): Promise<string> {
    return this.serial(async () => {
      await this.authorize(guild, channelId, userId);
      if (!tracks.length) throw new MusicUserError("That playlist has no songs that can be played.");
      const player = await this.ensurePlayer();
      return this.enqueueNow(player, userId, tracks);
    });
  }

  /**
   * Runs one Lavalink load or search outside the playback chain (#111), so a long playlist import never holds up
   * skips and other controls. Needs a connected Lavalink node.
   * @throws MusicUserError while Lavalink is unavailable.
   */
  public async load(identifier: string): Promise<LavalinkResponse | undefined> {
    if (!this.backend.available()) throw new MusicUserError("Music is still reconnecting. Please try again in a moment.");
    return this.backend.resolve(identifier);
  }

  /**
   * Queues as many of the tracks as fit under `MUSIC_MAX_QUEUE`, in order, for a playlist import (#111), with the same
   * channel and voice checks as a request. Unlike `enqueue` the list is not refused when it is too long: the songs that
   * don't fit are counted in `noRoom`. A full queue adds nothing and throws.
   * @throws MusicUserError when the member may not queue songs or the queue has no room.
   */
  public async enqueueAsManyAsFit(guild: Guild, channelId: string, userId: string, tracks: readonly Track[]): Promise<{ added: number; noRoom: number }> {
    return this.serial(async () => {
      await this.authorize(guild, channelId, userId);
      if (!tracks.length) throw new MusicUserError("That playlist has no songs that can be played.");
      const room = this.config.maxQueue - this.queue.length - (this.current ? 1 : 0);
      if (room <= 0) throw new MusicUserError(`The queue is full (${this.config.maxQueue} songs). Wait for space, then import again.`);
      const player = await this.ensurePlayer();
      const taken = tracks.slice(0, room);
      await this.enqueueNow(player, userId, taken);
      return { added: taken.length, noRoom: tracks.length - taken.length };
    });
  }

  /** The requested songs (the current one and the queue, never waiting music), for saving as a playlist. */
  public requestedTracks(): Track[] {
    return [...(this.current ? [this.current.track] : []), ...this.queue.map((entry) => entry.track)];
  }

  private async enqueueNow(player: Player, userId: string, tracks: readonly Track[]): Promise<string> {
    if (tracks.length + this.queue.length + (this.current ? 1 : 0) > this.config.maxQueue) {
      throw new MusicUserError(`That request exceeds the ${this.config.maxQueue}-song limit. Wait for space or request fewer songs.`);
    }
    await this.commit({ ...this.snapshot(), queue: [...this.queue, ...tracks.map((track) => ({ id: randomUUID(), track, requester: userId }))] });
    if (!this.current) {
      try { await this.advance(player); }
      catch {
        this.interrupted();
        return "Your request is queued, but playback is reconnecting. Check /music queue before resending.";
      }
    }
    if (this.current?.id === this.lastAnnouncedId) this.refreshSongCard();
    return tracks.length === 1 ? `Added **${escapeMarkdown(tracks[0]!.info.title.slice(0, 180))}**.` : `Added ${tracks.length} songs to the queue.`;
  }

  /**
   * Runs a playback control. The current song's requester and DJs (#76) control it directly; Owner-role members and
   * DJs clear the queue or stop playback. Anyone else in the music channel who presses skip casts a vote instead, and
   * the song skips once half of the listeners agree. Returns a message for the member when the control was a vote.
   */
  public async action(guild: Guild, channelId: string, userId: string, action: MusicAction, value?: number | string): Promise<string | undefined> {
    return this.serial(async (): Promise<string | undefined> => {
      await this.authorize(guild, channelId, userId);
      if (action === "clear" || action === "stop") await this.requireOwnerRole(guild, userId);
      else if (!this.current || this.current.requester !== userId) {
        if (!this.current) this.requireRequester(userId);
        else if (!(await this.isDj(guild, userId))) {
          if (action !== "skip") this.requireRequester(userId);
          const tally = this.skipBallot.vote(this.current.id, userId, this.listeners(guild, userId));
          if (!tally.passes) {
            return tally.alreadyVoted
              ? `You already voted to skip this song: ${tally.votes} of ${tally.needed} votes.`
              : `Your vote to skip is counted: ${tally.votes} of ${tally.needed} votes.`;
          }
          this.logger.info(`Skipped a song by vote: ${tally.votes} of ${tally.listeners} listeners.`);
          await this.skipCurrent();
          return `Skipped by vote: ${tally.votes} of ${tally.listeners} listeners agreed.`;
        }
      }
      // Dev note: The beat may stop, but the control plane must go on.
      if (action === "clear") {
        await this.commit({ ...this.snapshot(), queue: [] });
        this.refreshSongCard();
        return undefined;
      }
      if (action === "skip") {
        await this.skipCurrent();
        return undefined;
      }
      if (action === "stop") {
        const player = this.backend.available() && !this.resetConnection && Date.now() >= this.retryAfter
          ? this.backend.player(this.config.guildId) : undefined;
        await this.commit({ ...this.snapshot(), current: undefined, queue: [], position: 0, paused: false });
        this.idleCurrent = undefined;
        this.restoringId = undefined;
        this.pendingEnd = undefined;
        this.progress = undefined;
        if (!player) this.interrupted();
        else try {
          if (this.config.idlePlaylistUrl) await this.playNextIdle(player);
          else await player.stopTrack();
        } catch { this.interrupted(); }
        this.refreshSongCard();
        return undefined;
      }
      const player = await this.ensurePlayer();
      this.capturePosition();
      if (action === "volume") {
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) throw new MusicUserError("Volume must be from 0 to 100.");
        await this.commit({ ...this.snapshot(), volume: value });
        try { await player.setGlobalVolume(value); } catch (error) { this.resetConnection = true; throw error; }
      } else if (action === "sound") {
        const preset = typeof value === "string" && Object.hasOwn(SOUND_PRESETS, value) ? SOUND_PRESETS[value] : undefined;
        if (!preset) throw new MusicUserError("Unknown sound preset.");
        try { await player.setFilters(preset.filters); } catch (error) { this.resetConnection = true; throw error; }
        this.sound = value as string;
      } else if (action === "pause" || action === "resume") {
        if (!this.current) throw new MusicUserError("Nothing is playing right now.");
        await this.commit({ ...this.snapshot(), paused: action === "pause" });
        this.progress = undefined;
        try { await player.setPaused(this.paused); } catch (error) { this.resetConnection = true; throw error; }
      }
      this.refreshSongCard();
      return undefined;
    });
  }

  /** Ends the current song and plays the next one; the skip votes for it go with it. Runs inside `serial`. */
  private async skipCurrent(): Promise<void> {
    const player = this.backend.available() && !this.resetConnection && Date.now() >= this.retryAfter
      ? this.backend.player(this.config.guildId) : undefined;
    this.skipBallot.reset();
    await this.advance(player, true);
    this.refreshSongCard();
  }

  /** True when the member has the DJ role (#76), read fresh so a removed role stops working at once. */
  private async isDj(guild: Guild, userId: string): Promise<boolean> {
    const roleId = this.config.djRoleId;
    if (!roleId) return false;
    const member = await guild.members.fetch({ user: userId, force: true });
    return member.roles.cache.has(roleId);
  }

  /**
   * The members who count for vote skip: people in the music channel who can hear it, from the gateway's voice state
   * cache. The voter is always counted, because `authorize` just confirmed they are in the channel.
   */
  private listeners(guild: Guild, voterId: string): string[] {
    const states = guild.voiceStates?.cache;
    const inChannel = states ? [...states.values()].filter((state) => state.channelId === this.config.voiceChannelId) : [];
    const ids = countedListeners(inChannel.map((state) => ({ id: state.id, bot: state.member?.user.bot ?? false, deaf: Boolean(state.deaf) })));
    return ids.includes(voterId) ? ids : [...ids, voterId];
  }

  public async requireOwnerRole(guild: Guild, userId: string): Promise<void> {
    const roleId = process.env.OWNER_ROLE_ID?.trim();
    const djRoleId = this.config.djRoleId;
    if (!roleId && !djRoleId) throw new MusicUserError("Clear Queue and Stop Playback are unavailable until OWNER_ROLE_ID is configured.");
    const member = await guild.members.fetch({ user: userId, force: true });
    if ((roleId && member.roles.cache.has(roleId)) || (djRoleId && member.roles.cache.has(djRoleId))) return;
    throw new MusicUserError(djRoleId
      ? "Only members with the Owner role or the DJ role can clear the queue or stop playback."
      : "Only members with the Owner role can clear the queue or stop playback.");
  }

  public requireRequester(userId: string): void {
    if (!this.current) throw new MusicUserError("No song is playing. Playback controls become available to the next song's requester.");
    if (this.current.requester !== userId) {
      throw new MusicUserError(this.config.djRoleId
        ? "Only the person who requested the current song or a DJ can pause, resume or change the volume."
        : "Only the person who requested the current song can pause, resume or change the volume.");
    }
  }

  public describeQueue(nowOnly = false): string {
    const active = this.current ?? this.idleCurrent;
    const title = active ? escapeMarkdown(active.track.info.title.slice(0, 180)) : "Nothing playing — ready for requests";
    const lines = [`**${this.current ? this.paused ? "Paused" : "Now playing" : this.idleCurrent ? "Waiting music" : "Now playing"}:** ${title}`];
    if (active) {
      const progress = playbackProgress(this.activePosition(active), active.track.info.length, active.track.info.isStream, this.current ? this.paused : false);
      if (progress) lines.push(progress);
    }
    lines.push(`Volume: ${this.volume}% · Waiting: ${this.queue.length}`);
    if (this.idleCurrent && !this.current) lines.push("-# Waiting rotation • Your request plays immediately");
    if (!nowOnly) {
      lines.push(...this.queue.slice(0, 8).map((entry, index) => `${index + 1}. ${escapeMarkdown(entry.track.info.title.slice(0, 120))}`));
      if (this.queue.length > 8) lines.push(`…and ${this.queue.length - 8} more.`);
    }
    return lines.join("\n").slice(0, 1_990);
  }

  public auditSnapshot(): MusicAuditSnapshot {
    this.capturePosition();
    const active = this.current ?? this.idleCurrent;
    return {
      available: this.backend.available(),
      connected: Boolean(this.backend.player(this.config.guildId)),
      paused: this.paused,
      volume: this.volume,
      position: active ? this.activePosition(active) : this.position,
      current: active ? {
        title: active.track.info.title,
        artist: active.track.info.author,
        requester: this.current ? this.current.requester : "Waiting music",
        source: active.track.info.sourceName,
        duration: active.track.info.length,
        uri: active.track.info.uri,
      } : undefined,
      queue: this.queue.map((entry) => ({
        title: entry.track.info.title,
        artist: entry.track.info.author,
        requester: entry.requester,
      })),
    };
  }

  public async onMessage(message: Message): Promise<void> {
    if (!message.guild || message.guildId !== this.config.guildId || message.channelId !== this.config.requestChannelId || message.author.bot || message.webhookId || message.system || !message.content.trim()) return;
    if (!this.client.interactionRateLimiter.allow(`music-request:${message.author.id}`)) return;
    let content: string;
    try { content = await this.request(message.guild, message.channelId, message.author.id, message.content); }
    catch (error) { content = this.errorMessage(error); }
    const reply = await message.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
    const cleanup = setTimeout(() => {
      void Promise.allSettled([message.delete(), reply.delete()]).then((results) => {
        if (results.some((result) => result.status === "rejected")) this.logger.warn("Music request cleanup failed. Check Manage Messages in the request channel.");
      });
    }, 15_000);
    cleanup.unref();
  }

  public async lyricsMessage(requestId?: string, page = 0) {
    const entry = this.current;
    if (!entry && !requestId) return { content: "Nothing is playing right now.", embeds: [], components: [], allowedMentions: { parse: [] as never[] } };
    if (!entry || (requestId && requestId !== entry.id)) return { content: "The song has changed or stopped. Open View Lyrics again for the current song.", embeds: [], components: [], allowedMentions: { parse: [] as never[] } };
    return this.lyrics.message(entry.track, entry.id, page);
  }

  public nowPlayingMessage() {
    const embed = new EmbedBuilder().setColor(PANEL_COLORS.accent).setDescription(this.describeQueue(true));
    const files = [];
    const info = (this.current ?? this.idleCurrent)?.track.info;
    let artwork: string | undefined;
    if (info?.artworkUrl) {
      try {
        const url = new URL(info.artworkUrl);
        if (url.protocol === "https:" && !url.username && !url.password) artwork = url.href;
    } catch { /* Dev note: Bad album art does not cancel the concert. */ }
    }
    if (!artwork && info?.sourceName === "youtube" && /^[A-Za-z0-9_-]{11}$/.test(info.identifier)) {
      artwork = `https://i.ytimg.com/vi/${info.identifier}/hqdefault.jpg`;
    }
    if (!artwork) {
      const filename = "music-now-playing.png";
      artwork = `attachment://${filename}`;
      files.push(createPanelBanner({ artwork: "now-playing", filename, title: "Music Lounge", subtitle: "Now playing", detail: "Queue • Controls • Lyrics" }));
    }
    if (artwork) embed.setImage(artwork);
    return { content: "", embeds: [embed], files, allowedMentions: { parse: [] as never[] } };
  }

  private announceTrack(id: string): void {
    if (this.stopped || !this.current || this.current.id !== id || this.lastAnnouncedId === id) return;
    this.lastAnnouncedId = id;
    this.refreshSongCard();
    const requester = this.current.requester;
    const message = this.nowPlayingMessage();
    message.embeds[0].setTitle("🎵 Your song is playing").setFooter({ text: "Use the music channel controls to manage your song." });
    const components = [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
      .setStyle(ButtonStyle.Link).setLabel("Open Music Lounge")
      .setURL(`https://discord.com/channels/${this.config.guildId}/${this.config.requestChannelId}`))];
    void this.client.users.fetch(requester).then((user) => sendMemberDm(this.client, user, { ...message, components })).catch((error: unknown) => {
      // Dev note: A closed DM is not a request to stop the music.
      if (typeof error === "object" && error !== null && "code" in error && error.code === 50007) return;
      this.logger.warn("Could not deliver the song-start DM; playback is unaffected.");
    });
  }

  private refreshSongCard(): void {
    this.lastProgressCardAt = Date.now();
    this.announcements = this.announcements.then(async () => {
      if (this.stopped) return;
      const message = this.nowPlayingMessage();
      message.embeds[0].setTitle("🎵 Music Lounge").setFooter({ text: NOW_PLAYING_MARKER });
      if (this.current) message.embeds[0].addFields({ name: "Requested by", value: `<@${this.current.requester}>` });
      else if (this.idleCurrent) message.embeds[0].addFields({ name: "Player mode", value: "Waiting music • Requests take priority" });
      await this.nowPlayingPanel.update(message);
    }).catch(() => {
      this.logger.warn("Could not update the song card. Check Read Message History, Send Messages and Embed Links in the music request channel.");
    });
  }

  public errorMessage(error: unknown): string {
    if (error instanceof MusicUserError) return error.message;
    return "Music is temporarily unavailable. Check Lavalink, enabled audio sources, and the bot's voice permissions.";
  }

  private async ensurePlayer(): Promise<Player> {
    const interruptionVersion = this.interruptionVersion;
    if (Date.now() < this.retryAfter) throw new MusicUserError("Music is reconnecting. Retrying in a few seconds; your saved song and queue are preserved.");
    if (!this.backend.available()) throw new MusicUserError("Lavalink is reconnecting. Please try again shortly.");
    const guild = this.client.guilds.cache.get(this.config.guildId);
    if (!guild?.available) throw new MusicUserError("The music server is not available on this shard.");
    // Every path that (re)joins goes through here, so the restart check (#60) runs before anything plays.
    if (this.restoreCheckPending) await this.keepPresentRequesters();
    const channel = await guild.channels.fetch(this.config.voiceChannelId);
    if (channel?.type !== ChannelType.GuildVoice) throw new MusicUserError("The configured music voice channel is unavailable.");
    if (await this.client.voiceRooms?.isManagedChannel(guild.id, channel.id)) throw new MusicUserError("Music needs a permanent voice channel separate from join-to-create rooms.");
    const member = await guild.members.fetchMe();
    if (!channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
      throw new MusicUserError("The bot needs View Channel, Connect, and Speak in the music voice channel.");
    }
    let player = this.backend.player(guild.id);
    if (player && (this.resetConnection || member.voice.channelId !== channel.id)) {
      await this.backend.leave(guild.id);
      player = undefined;
    }
    if (!player) {
      // Discord can still list the bot in a voice channel after a restart or a timed-out join. Joining on top of that
      // stale state sometimes never gets a voice server update, so the join times out; leave cleanly first.
      if (member.voice.channelId) await this.releaseStaleVoice(guild);
      player = await this.backend.join(guild.id, channel.id, guild.shardId);
      try {
        await player.setGlobalVolume(this.volume);
        if (this.sound !== "off") await player.setFilters(SOUND_PRESETS[this.sound]!.filters);
        if (this.current) await this.play(player, this.current);
      } catch (error) { this.resetConnection = true; throw error; }
    }
    if (interruptionVersion !== this.interruptionVersion) throw new MusicUserError("Playback was interrupted during recovery; the same song will be retried.");
    this.resetConnection = false;
    return player;
  }

  /**
   * Restart recovery (#60). The saved song, position and queue come back from the database, but members who left the
   * music channel while the bot was down were never seen leaving, so their songs would play to an empty room. This
   * applies the same rule as `onVoiceState` (a requester's songs go when they leave), once, against the voice states
   * Discord sent with the guild, before the first join. Only songs whose requester is in the music channel resume; if none are, nothing
   * resumes and the player goes back to its idle state (waiting music, when configured). The check is kept for the
   * next attempt if the database write fails, so a failed save never plays the unchecked queue.
   */
  private async keepPresentRequesters(): Promise<void> {
    const guild = this.client.guilds.cache.get(this.config.guildId);
    if (!guild) return;
    const present = new Set([...(guild.voiceStates?.cache.values() ?? [])]
      .filter((state) => state.channelId === this.config.voiceChannelId && !(state.member?.user.bot ?? false))
      .map((state) => state.id));
    const saved = (this.current ? 1 : 0) + this.queue.length;
    const queue = this.queue.filter((entry) => present.has(entry.requester));
    const keepCurrent = Boolean(this.current && present.has(this.current.requester));
    const kept = (keepCurrent ? 1 : 0) + queue.length;
    if (kept === saved) {
      this.restoreCheckPending = false;
      this.logger.info(`Resuming the saved music queue after the restart: ${kept} ${kept === 1 ? "song" : "songs"}${this.current ? ", from the saved position" : ""}.`);
      return;
    }
    if (keepCurrent) await this.commit({ ...this.snapshot(), queue });
    else {
      // The next present member's song starts from the beginning through the usual `advance` in `recover`.
      await this.commit({ ...this.snapshot(), current: undefined, queue, position: 0, paused: false });
      this.restoringId = undefined;
    }
    this.restoreCheckPending = false;
    this.logger.info(kept
      ? `Resuming ${kept} saved ${kept === 1 ? "song" : "songs"} after the restart; dropped ${saved - kept} whose requesters are no longer in the music channel.`
      : `Nobody who queued the ${saved} saved ${saved === 1 ? "song" : "songs"} is in the music channel any more, so nothing resumes after the restart.`);
    this.refreshSongCard();
  }

  private async releaseStaleVoice(guild: Guild): Promise<void> {
    this.logger.info("The bot is still shown in a voice channel without a music player (left over from a restart or a failed join). Leaving it first so the join completes.");
    guild.shard.send({ op: GatewayOpcodes.VoiceStateUpdate, d: { guild_id: guild.id, channel_id: null, self_mute: false, self_deaf: false } });
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
      if (!(await guild.members.fetchMe()).voice.channelId) return;
    }
  }

  /** Startup and recovery checker: says when the music player can't get into its voice channel, and when it does. */
  private reportJoin(error?: unknown): void {
    if (!error) {
      if (this.joinFailures > 0) this.logger.info(`Music joined its voice channel after ${this.joinFailures} failed ${this.joinFailures === 1 ? "attempt" : "attempts"}.`);
      else if (!this.joinedOnce) this.logger.info("Music joined its voice channel.");
      this.joinedOnce = true;
      this.joinFailures = 0;
      return;
    }
    this.joinFailures++;
    if (this.joinFailures > 1 && Date.now() - this.lastJoinWarning < 300_000) return;
    this.lastJoinWarning = Date.now();
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Music could not join its voice channel (attempt ${this.joinFailures}), retrying automatically: ${reason}`);
  }

  private activePosition(entry: QueueEntry): number {
    const player = this.backend.player(this.config.guildId);
    return player?.track === entry.track.encoded && Number.isFinite(player.position) ? Math.max(0, player.position) : this.current?.id === entry.id ? this.position : 0;
  }

  private async play(player: Player, entry: QueueEntry): Promise<void> {
    this.progress = { id: entry.id, position: this.position, at: Date.now() };
    const position = entry.track.info.isSeekable && !entry.track.info.isStream ? Math.min(this.position, Math.max(0, entry.track.info.length - 1)) : 0;
    try { await player.playTrack({ track: { encoded: entry.track.encoded, userData: { requestId: entry.id } }, position, paused: this.paused }); }
    catch (error) { this.interrupted(entry.id); throw error; }
  }

  private async advance(player: Player | undefined, stopCurrent = false, remaining = this.queue): Promise<void> {
    const [entry, ...queue] = remaining;
    await this.commit({ ...this.snapshot(), current: entry, queue, paused: false, position: 0 });
    this.idleCurrent = undefined;
    this.restoringId = undefined;
    this.pendingEnd = undefined;
    this.progress = undefined;
    if (!player) { this.interrupted(); return; }
    if (entry) await this.play(player, entry);
    else if (this.config.idlePlaylistUrl) await this.playNextIdle(player);
    else if (stopCurrent) {
      try { await player.stopTrack(); } catch (error) { this.resetConnection = true; throw error; }
    }
  }

  private async loadIdleTracks(): Promise<void> {
    if (!this.config.idlePlaylistUrl || this.idleTracks.length) return;
    if (!this.idleLoading) {
      this.idleLoading = (async () => {
        const tracks = loadedTracks(await this.backend.resolve(this.config.idlePlaylistUrl!));
        this.idleTracks = tracks.slice(0, 500);
        if (!this.idleTracks.length) throw new Error("The waiting-music playlist did not contain playable tracks.");
      })().finally(() => { this.idleLoading = undefined; });
    }
    await this.idleLoading;
  }

  private async playNextIdle(player: Player): Promise<void> {
    if (!this.config.idlePlaylistUrl || this.current || this.queue.length) return;
    await this.loadIdleTracks();
    const track = this.idleTracks[this.idleIndex % this.idleTracks.length];
    this.idleIndex = (this.idleIndex + 1) % this.idleTracks.length;
    const entry: QueueEntry = { id: `idle-${randomUUID()}`, track, requester: "waiting-music" };
    this.idleCurrent = entry;
    this.position = 0;
    try {
      await player.playTrack({ track: { encoded: track.encoded, userData: { requestId: entry.id } }, position: 0, paused: false });
      this.refreshSongCard();
    } catch (error) {
      this.idleCurrent = undefined;
      throw error;
    }
  }

  private interrupted(id?: string): void {
    if (this.stopped || (id && id !== this.current?.id && id !== this.idleCurrent?.id)) return;
    // Dev note: Two wrong notes do not make a retry timer right.
    // Dev note: Duplicate failures do not get extra sand in the retry glass.
    if (this.resetConnection && Date.now() < this.retryAfter) return;
    this.interruptionVersion++;
    // Dev note: Preserve the track position; walking without rhythm is discouraged.
    if (this.current) this.capturePosition();
    this.resetConnection = true;
    this.restoringId = this.current?.id;
    if (id === this.idleCurrent?.id || !this.current) this.idleCurrent = undefined;
    this.pendingEnd = undefined;
    this.progress = undefined;
    this.scheduleRecovery(true);
  }

  private finish(id?: string): void {
    if (!id || this.stopped) return;
    void this.serial(async () => {
      if (this.idleCurrent?.id === id && !this.current) {
        this.idleCurrent = undefined;
        const player = await this.ensurePlayer();
        await this.playNextIdle(player);
        return;
      }
      if (this.current?.id !== id) return;
      if (this.restoringId === id || !this.backend.available() || Date.now() < this.retryAfter) {
        this.resetConnection = true;
        this.scheduleRecovery(true);
        return;
      }
      this.pendingEnd = { id };
      const player = await this.ensurePlayer();
      await this.advance(player);
      if (!this.current) this.refreshSongCard();
      this.pendingEnd = undefined;
    }, true).catch(() => undefined);
  }

  private scheduleRecovery(failed = false): void {
    if (this.stopped || !this.started) return;
    clearTimeout(this.timer);
    if (failed) this.retryAfter = Date.now() + 10_000;
    const delay = this.retryAfter > Date.now() ? this.retryAfter - Date.now() : 30_000;
    this.timer = setTimeout(() => this.recover(), delay);
  }

  private recover(): void {
    if (!this.started || this.stopped || this.recovering) return;
    // The guild can arrive after the ready event on a cold start; check again instead of waiting for the next Lavalink event.
    if (!this.client.guilds.cache.has(this.config.guildId)) { this.scheduleRecovery(); return; }
    if (!this.panel.ready) void this.panel.publish().then(() => this.refreshSongCard()).catch(() => {
      if (Date.now() - this.lastPanelWarning < 60_000) return;
      this.lastPanelWarning = Date.now();
      this.logger.warn("Music panel unavailable. Check View Channel, Send Messages, Read Message History, and Attach Files in the music request channel.");
    });
    if (Date.now() < this.retryAfter) return;
    clearTimeout(this.timer);
    if (!this.backend.available()) { this.scheduleRecovery(true); return; }
    this.recovering = true;
    let failed = false;
    void this.serial(async () => {
      let player: Player;
      try { player = await this.ensurePlayer(); this.reportJoin(); } catch (error) { this.reportJoin(error); throw error; }
      if (this.pendingEnd?.id === this.current?.id && this.pendingEnd) {
        await this.advance(player);
        this.pendingEnd = undefined;
      } else if (!this.current && this.queue.length) await this.advance(player);
      else if (!this.current && !this.idleCurrent && this.config.idlePlaylistUrl) await this.playNextIdle(player);
    }, true).catch(() => { failed = true; }).finally(() => { this.recovering = false; this.scheduleRecovery(failed); });
  }
}
