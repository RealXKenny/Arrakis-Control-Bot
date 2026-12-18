import { createPanelStorage } from "../../helpers/panelStorage.js";
import { Collection, ChannelType, type Client, type Guild, type Message, type MessageCreateOptions, type VoiceState } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoadType, type Track } from "shoukaku";
import type { MusicConfig } from "../../../src/infrastructure/config/music.js";
import type { MusicEvents } from "../../../src/infrastructure/audio/LavalinkConnection.js";
import { MusicService } from "../../../src/modules/music/MusicService.js";
import type { MusicState } from "../../../src/infrastructure/database/music/MusicRepository.js";

const mocked = vi.hoisted(() => ({ events: undefined as MusicEvents | undefined, connected: false, available: true, me: { voice: { channelId: null as string | null } },
  resolve: vi.fn(), join: vi.fn(), leave: vi.fn(), close: vi.fn(), freezePosition: vi.fn(),
  player: { track: null as string | null, position: 0, playTrack: vi.fn(), stopTrack: vi.fn(), setPaused: vi.fn(), setGlobalVolume: vi.fn() },
}));
vi.mock("../../../src/infrastructure/audio/LavalinkConnection.js", () => ({ LavalinkConnection: class {
  constructor(_client: unknown, _config: unknown, events: MusicEvents) { mocked.events = events; }
  available() { return mocked.available; }
  player() { return mocked.connected ? mocked.player : undefined; }
  resolve = mocked.resolve;
  join = mocked.join;
  leave = mocked.leave;
  close = mocked.close;
  freezePosition = mocked.freezePosition;
} }));

const config: MusicConfig = { guildId: "guild", voiceChannelId: "voice", requestChannelId: "requests", url: "localhost:2333", password: "test", secure: false, searchPrefix: "scsearch", volume: 30, maxQueue: 3 };
const services: MusicService[] = [];
function track(title = "Song"): Track {
  return { encoded: title, info: { title, author: "Artist", identifier: title, isSeekable: true, isStream: false, length: 1000, position: 0, sourceName: "soundcloud" }, pluginInfo: {} };
}
/** Members in the music voice channel for vote skip; four people by default, so a skip needs two votes. */
function listenerStates(ids: string[], extra: Array<{ id: string; bot?: boolean; deaf?: boolean; channelId?: string }> = []) {
  return new Collection([...ids.map((id) => ({ id })), ...extra].map((entry) => [entry.id, {
    id: entry.id, channelId: "channelId" in entry && entry.channelId !== undefined ? entry.channelId : "voice", deaf: "deaf" in entry ? Boolean(entry.deaf) : false, member: { user: { bot: "bot" in entry ? Boolean(entry.bot) : false } },
  }]));
}
function setup(saved?: MusicState, configOverrides: Partial<MusicConfig> = {}) {
  const user = { voice: { channelId: "voice" }, roles: { cache: new Collection([["owner-role", {}]]) } };
  const me = { voice: { channelId: null as string | null } };
  mocked.me = me;
  const shardSend = vi.fn().mockImplementation(() => { me.voice.channelId = null; });
  const guild = { id: "guild", available: true, shardId: 0, shard: { send: shardSend }, voiceStates: { cache: listenerStates(["owner", "other", "user", "third"]) }, members: { fetch: vi.fn().mockResolvedValue(user), fetchMe: vi.fn().mockResolvedValue(me) },
    channels: { fetch: vi.fn().mockResolvedValue({ id: "voice", type: ChannelType.GuildVoice, permissionsFor: () => ({ has: () => true }) }) } };
  const edit = vi.fn().mockResolvedValue(undefined);
  const messages = new Collection<string, { id: string; author: { id: string }; embeds: unknown; components: unknown; edit: typeof edit }>();
  const send = vi.fn().mockImplementation((payload: MessageCreateOptions) => {
    const id = String(messages.size + 1);
    const message = { id, author: { id: "bot" }, embeds: JSON.parse(JSON.stringify(payload.embeds ?? [])) as unknown, components: payload.components ?? [], edit };
    messages.set(id, message);
    return Promise.resolve(message);
  });
  const dm = vi.fn().mockResolvedValue(undefined);
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, users: { fetch: vi.fn().mockResolvedValue({ send: dm }) }, channels: { fetch: vi.fn().mockResolvedValue({ id: "requests", isSendable: () => true, isDMBased: () => false, guildId: "guild", messages: { fetch: vi.fn().mockImplementation((options: { message?: string }) => options.message ? Promise.resolve(messages.get(options.message)) : Promise.resolve(messages)) }, send }) },
    guilds: { cache: new Collection([["guild", guild]]) }, logger: { warn: vi.fn(), info: vi.fn() }, interactionRateLimiter: { allow: () => true } };
  const storage = { initialize: vi.fn().mockResolvedValue(undefined), load: vi.fn().mockResolvedValue(saved), save: vi.fn().mockResolvedValue(undefined) };
  const service = new MusicService(client as unknown as Client, { ...config, ...configOverrides }, storage);
  services.push(service);
  return { service, guild: guild as unknown as Guild, user, me, client, storage, send, edit, dm, shardSend };
}
function requestId(index: number): string { return mocked.player.playTrack.mock.calls[index][0].track.userData.requestId; }
function voiceState(guild: Guild, id: string, channelId: string | null): VoiceState {
  return { guild, id, channelId } as VoiceState;
}

beforeEach(() => {
  vi.stubEnv("OWNER_ROLE_ID", "owner-role");
  vi.clearAllMocks(); mocked.connected = false; mocked.available = true;
  mocked.freezePosition.mockResolvedValue(undefined);
  mocked.resolve.mockResolvedValue({ loadType: LoadType.SEARCH, data: [track()] });
  mocked.join.mockImplementation(() => { mocked.connected = true; mocked.me.voice.channelId = "voice"; return Promise.resolve(mocked.player); });
  mocked.leave.mockImplementation(() => { mocked.connected = false; mocked.me.voice.channelId = null; return Promise.resolve(); });
  mocked.player.track = null; mocked.player.position = 0;
  mocked.player.playTrack.mockImplementation((options) => { mocked.player.track = options.track.encoded; mocked.player.position = options.position ?? 0; return Promise.resolve(); });
});
afterEach(async () => { for (const service of services.splice(0)) await service.stop(); vi.unstubAllEnvs(); });

it("joins the permanent channel, sets volume and plays the first search result", async () => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "user", "my song");
  expect(mocked.resolve).toHaveBeenCalledWith("scsearch:my song");
  expect(mocked.join).toHaveBeenCalledWith("guild", "voice", 0);
  expect(mocked.player.setGlobalVolume).toHaveBeenCalledWith(30);
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
  expect(service.describeQueue()).toContain("Song");
});

it("waits for Lavalink to become ready before accepting playback interactions", async () => {
  vi.useFakeTimers();
  try {
    mocked.available = false;
    const { service } = setup();
    const ready = service.waitUntilReady();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(mocked.join).not.toHaveBeenCalled();
    mocked.available = true;
    await vi.advanceTimersByTimeAsync(500);
    await ready;
    expect(mocked.join).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it("retries a transient voice join failure while the interaction remains deferred", async () => {
  vi.useFakeTimers();
  try {
    const { service } = setup();
    mocked.join.mockRejectedValueOnce(new Error("temporary voice handshake failure"));
    const ready = service.waitUntilReady();
    await vi.advanceTimersByTimeAsync(500);
    await ready;
    expect(mocked.join).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it("ends a readiness wait with a clear retry message after 30 seconds", async () => {
  vi.useFakeTimers();
  try {
    mocked.available = false;
    const { service } = setup();
    const result = expect(service.waitUntilReady()).rejects.toThrow("still reconnecting");
    await vi.advanceTimersByTimeAsync(30_000);
    await result;
    expect(mocked.join).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("removes a departing requester's current and queued songs while preserving other requests", async () => {
  const { service, guild, storage } = setup(undefined, { maxQueue: 6 });
  for (const title of ["A now", "B next", "A later", "C later"]) mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [track(title)] });
  await service.request(guild, "requests", "A", "first");
  await service.request(guild, "requests", "B", "second");
  await service.request(guild, "requests", "A", "third");
  await service.request(guild, "requests", "C", "fourth");

  await service.onVoiceState(voiceState(guild, "A", "voice"), voiceState(guild, "A", null));

  expect(storage.save.mock.lastCall![1]).toMatchObject({ current: { requester: "B" }, queue: [{ requester: "C" }], position: 0 });
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
  expect(mocked.player.playTrack.mock.lastCall![0].track.encoded).toBe("B next");
  expect(service.describeQueue()).not.toContain("A later");
});

it("removes only a departing requester's queued songs without interrupting playback", async () => {
  const { service, guild, storage } = setup(undefined, { maxQueue: 6 });
  for (const title of ["A now", "B next", "C later", "B later"]) mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [track(title)] });
  await service.request(guild, "requests", "A", "first");
  await service.request(guild, "requests", "B", "second");
  await service.request(guild, "requests", "C", "third");
  await service.request(guild, "requests", "B", "fourth");

  await service.onVoiceState(voiceState(guild, "B", "voice"), voiceState(guild, "B", "another-voice"));

  expect(storage.save.mock.lastCall![1]).toMatchObject({ current: { requester: "A" }, queue: [{ requester: "C" }] });
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
});

it("stops requested playback when its requester leaves and no other songs remain", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "A", "song");

  await service.onVoiceState(voiceState(guild, "A", "voice"), voiceState(guild, "A", null));

  expect(storage.save.mock.lastCall![1]).toMatchObject({ current: undefined, queue: [], position: 0, paused: false });
  expect(mocked.player.stopTrack).toHaveBeenCalledOnce();
});

it("returns to waiting music when the last requester's song is removed", async () => {
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.PLAYLIST, data: { tracks: [track("Waiting Song")] } });
  const { service, guild } = setup(undefined, { idlePlaylistUrl: "https://example.com/idle" });
  service.start();
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledOnce());
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [track("Requested Song")] });
  await service.request(guild, "requests", "A", "song");

  await service.onVoiceState(voiceState(guild, "A", "voice"), voiceState(guild, "A", null));

  expect(mocked.player.playTrack).toHaveBeenCalledTimes(3);
  expect(mocked.player.playTrack.mock.lastCall![0].track.encoded).toBe("Waiting Song");
  expect(service.auditSnapshot().current?.requester).toBe("Waiting music");
});

it("ignores voice updates that do not leave the configured music channel", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "A", "song");
  const saves = storage.save.mock.calls.length;
  await service.onVoiceState(voiceState(guild, "A", "voice"), voiceState(guild, "A", "voice"));
  await service.onVoiceState(voiceState(guild, "A", "another-voice"), voiceState(guild, "A", null));
  expect(storage.save).toHaveBeenCalledTimes(saves);
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
});

it("keeps a departing requester's song when the database cannot save its removal", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "A", "song");
  storage.save.mockRejectedValueOnce(new Error("database offline"));
  await expect(service.onVoiceState(voiceState(guild, "A", "voice"), voiceState(guild, "A", null))).rejects.toThrow("database");
  expect(service.auditSnapshot().current?.requester).toBe("A");
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
});

it("plays the configured waiting album while idle and gives real requests immediate priority", async () => {
  const idleOne = track("Waiting One");
  const idleTwo = track("Waiting Two");
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.PLAYLIST, data: { tracks: [idleOne, idleTwo] } });
  const { service, guild, storage } = setup(undefined, { idlePlaylistUrl: "https://open.spotify.com/album/1LwWQxFI1bS42McjRrQlRw" });

  service.start();
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(1));
  expect(mocked.resolve).toHaveBeenNthCalledWith(1, "https://open.spotify.com/album/1LwWQxFI1bS42McjRrQlRw");
  expect(service.describeQueue()).toContain("Waiting music");
  expect(service.describeQueue()).toContain("Waiting One");
  expect(storage.save).not.toHaveBeenCalled();

  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [track("Requested Song")] });
  await service.request(guild, "requests", "user", "requested song");
  expect(mocked.player.playTrack).toHaveBeenLastCalledWith(expect.objectContaining({ track: expect.objectContaining({ encoded: "Requested Song" }) }));
  expect(service.describeQueue()).toContain("Requested Song");
  expect(service.describeQueue()).not.toContain("Waiting music");
});

it("returns to waiting music and advances its album after requested playback ends", async () => {
  const idleOne = track("Waiting One");
  const idleTwo = track("Waiting Two");
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.PLAYLIST, data: { tracks: [idleOne, idleTwo] } });
  const { service, guild } = setup(undefined, { idlePlaylistUrl: "https://open.spotify.com/album/1LwWQxFI1bS42McjRrQlRw" });
  service.start();
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(1));
  const firstIdleId = requestId(0);
  mocked.events!.ended(firstIdleId);
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(2));
  expect(mocked.player.playTrack).toHaveBeenLastCalledWith(expect.objectContaining({ track: expect.objectContaining({ encoded: "Waiting Two" }) }));

  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [track("Requested Song")] });
  await service.request(guild, "requests", "user", "requested song");
  const request = requestId(2);
  mocked.events!.ended(request);
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(4));
  expect(service.describeQueue()).toContain("Waiting music");
});

it("normalizes a quoted title and artist and queues the best search match", async () => {
  const { service, guild } = setup();
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [
    { ...track("~EVAN COVER || 'As It Was' By Harry Styles at KCON~"), info: { ...track().info, title: "~EVAN COVER || 'As It Was' By Harry Styles at KCON~", author: "Evan" } },
    { ...track("As It Was"), info: { ...track().info, title: "As It Was", author: "Harry Styles" } },
  ] });

  await service.request(guild, "requests", "user", '"As It Was" by Harry Styles');

  expect(mocked.resolve).toHaveBeenCalledWith("scsearch:As It Was Harry Styles");
  expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ track: expect.objectContaining({ encoded: "As It Was" }) }));
  expect(service.auditSnapshot()).toMatchObject({
    available: true,
    connected: true,
    current: { title: "As It Was", artist: "Harry Styles", requester: "user" },
    queue: [],
  });
});

it("advances once on track end and rejects delayed duplicate end events", async () => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "user", "one");
  await service.request(guild, "requests", "user", "two");
  const first = requestId(0);
  mocked.events!.ended(first);
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(2));
  mocked.events!.ended(first);
  await service.action(guild, "requests", "user", "volume", 40);
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
});

it("stays connected after stop and clears the queue", async () => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "user", "one");
  await service.request(guild, "requests", "user", "two");
  await service.action(guild, "requests", "user", "stop");
  expect(mocked.leave).not.toHaveBeenCalled();
  expect(service.describeQueue()).toContain("Nothing playing");
  expect(service.describeQueue()).toContain("Waiting: 0");
});

it("requires the configured request channel and voice membership before playback", async () => {
  const { service, guild, user } = setup();
  await expect(service.request(guild, "other", "user", "song")).rejects.toThrow("request channel");
  user.voice.channelId = "other";
  await expect(service.request(guild, "requests", "user", "song")).rejects.toThrow("Join the music");
  await expect(service.action(guild, "requests", "user", "skip")).rejects.toThrow("Join the music");
  expect(mocked.join).not.toHaveBeenCalled();
});

it("rejects oversized playlists atomically", async () => {
  const { service, guild } = setup();
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.PLAYLIST, data: { tracks: [track("a"), track("b"), track("c"), track("d")] } });
  await expect(service.request(guild, "requests", "user", "playlist")).rejects.toThrow("3-song limit");
  expect(mocked.player.playTrack).not.toHaveBeenCalled();
  expect(service.describeQueue()).toContain("Waiting: 0");
});

it("recovers the current track after Lavalink reconnects", async () => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "user", "song");
  service.start();
  await vi.waitFor(() => expect(mocked.join).toHaveBeenCalledTimes(1));
  mocked.events!.ready();
  // Dev note: Startup recovery may still be active; another ready event is safe.
  await new Promise((resolve) => setTimeout(resolve, 10));
  mocked.events!.ready();
  await vi.waitFor(() => expect(mocked.player.playTrack.mock.calls.length).toBeGreaterThan(1));
  expect(mocked.leave).toHaveBeenCalledWith("guild");
});

it("keeps a request queued if playback fails and does not expose server errors", async () => {
  const { service, guild, client } = setup();
  mocked.player.playTrack.mockRejectedValueOnce(new Error("secret credential"));
  await expect(service.request(guild, "requests", "user", "song")).resolves.toContain("queued, but playback is reconnecting");
  expect(service.describeQueue()).toContain("Song");
  expect(service.errorMessage(new Error("secret credential"))).not.toContain("secret credential");
  expect(client.logger.warn).not.toHaveBeenCalled();
});

it("supports pause/resume, skip and bounded volume", async () => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "user", "one");
  await service.request(guild, "requests", "user", "two");
  await service.action(guild, "requests", "user", "pause");
  expect(mocked.player.setPaused).toHaveBeenLastCalledWith(true);
  await service.action(guild, "requests", "user", "resume");
  expect(mocked.player.setPaused).toHaveBeenLastCalledWith(false);
  await expect(service.action(guild, "requests", "user", "volume", 101)).rejects.toThrow("Volume");
  await service.action(guild, "requests", "user", "skip");
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
});

it("shows current artwork and drops it after playback stops", async () => {
  const { service, guild } = setup();
  const song = track();
  song.info.artworkUrl = "https://example.com/cover.jpg";
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [song] });
  await service.request(guild, "requests", "user", "song");
  expect(service.nowPlayingMessage().embeds[0].toJSON().image?.url).toBe(song.info.artworkUrl);
  await service.action(guild, "requests", "user", "stop");
  expect(service.nowPlayingMessage().embeds[0].toJSON().image?.url).toBe("attachment://music-now-playing.png");
  expect(service.nowPlayingMessage().files).toHaveLength(1);
});

it("falls back to a YouTube thumbnail when artwork is missing or invalid", async () => {
  const { service, guild } = setup();
  const song = track();
  Object.assign(song.info, { sourceName: "youtube", identifier: "LDU_Txk06tM", artworkUrl: "not a URL" });
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [song] });
  await service.request(guild, "requests", "user", "song");
  expect(service.nowPlayingMessage().embeds[0].toJSON().image?.url).toBe("https://i.ytimg.com/vi/LDU_Txk06tM/hqdefault.jpg");
});

it.each(["pause", "resume", "volume"] as const)("restricts %s to the current requester while others can queue", async (action) => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "owner", "one");
  await service.request(guild, "requests", "other", "two");
  await expect(service.action(guild, "requests", "other", action, 40)).rejects.toThrow("Only the person");
  await service.action(guild, "requests", "owner", "skip");
  await expect(service.action(guild, "requests", "owner", "pause")).rejects.toThrow("Only the person");
  await service.action(guild, "requests", "other", "pause");
});

it("restores requester ownership, queue, position, pause and volume before playing", async () => {
  const saved: MusicState = { current: { id: "old", requester: "owner", track: track("restored") },
    queue: [{ id: "next", requester: "other", track: track("next") }], position: 450, paused: true, volume: 67 };
  const { service, guild } = setup(saved);
  await service.initialize();
  await service.action(guild, "requests", "owner", "resume");
  expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ position: 450, paused: true }));
  expect(mocked.player.setGlobalVolume).toHaveBeenCalledWith(67);
  expect(service.describeQueue()).toContain("next");
  expect(await service.action(guild, "requests", "other", "skip")).toBe("Your vote to skip is counted: 1 of 2 votes.");
  expect(service.describeQueue()).toContain("restored");
});

it("checkpoints position and saves it on graceful shutdown", async () => {
  vi.useFakeTimers();
  try {
    const { service, guild, storage } = setup();
    await service.request(guild, "requests", "user", "one");
    service.start();
    mocked.player.position = 700;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(storage.save).toHaveBeenLastCalledWith("guild", expect.objectContaining({ position: 700 }));
    mocked.player.position = 850;
    await service.stop();
    expect(storage.save).toHaveBeenLastCalledWith("guild", expect.objectContaining({ position: 850 }));
  } finally { vi.useRealTimers(); }
});

it("does not mutate the queue or skip playback if the database write fails", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "user", "one");
  await service.request(guild, "requests", "other", "two");
  storage.save.mockRejectedValueOnce(new Error("database offline"));
  await expect(service.action(guild, "requests", "user", "skip")).rejects.toThrow("database");
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
  expect(service.describeQueue()).toContain("Waiting: 1");
  storage.save.mockRejectedValueOnce(new Error("database offline"));
  await expect(service.request(guild, "requests", "other", "three")).rejects.toThrow("database");
  expect(service.describeQueue()).toContain("Waiting: 1");
});

it("persists stop so a restart does not resurrect cleared songs", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "user", "one");
  await service.action(guild, "requests", "user", "stop");
  expect(storage.save).toHaveBeenLastCalledWith("guild", expect.objectContaining({ current: undefined, queue: [], position: 0, paused: false }));
});

it("starts live streams at the live edge instead of seeking to a saved offset", async () => {
  const live = track(); live.info.isStream = true; live.info.isSeekable = false;
  const { service, guild } = setup({ current: { id: "live", requester: "user", track: live }, queue: [], position: 900, paused: false, volume: 30 });
  await service.action(guild, "requests", "user", "volume", 40);
  expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ position: 0 }));
});

it("keeps a single card across track changes and suppresses duplicate start events", async () => {
  const { service, guild, send, edit } = setup();
  const song = track("Same song"); song.info.artworkUrl = "https://example.com/cover.jpg";
  mocked.resolve.mockResolvedValue({ loadType: LoadType.SEARCH, data: [song] });
  await service.request(guild, "requests", "user", "one");
  await service.request(guild, "requests", "other", "two");
  expect(send).not.toHaveBeenCalled();
  mocked.events!.started(requestId(0));
  mocked.events!.started(requestId(0));
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0][0].embeds[0].toJSON()).toMatchObject({ image: { url: song.info.artworkUrl }, fields: [{ name: "Requested by", value: "<@user>" }] });
  expect(send.mock.calls[0][0].allowedMentions).toEqual({ parse: [] });
  await service.action(guild, "requests", "user", "skip");
  mocked.events!.started(requestId(0)); // Dev note: The old track arrived late, like a drummer missing the count-in.
  mocked.events!.started(requestId(1));
  await vi.waitFor(() => expect(edit).toHaveBeenCalled());
  expect(send).toHaveBeenCalledTimes(1);
  expect(edit.mock.lastCall![0].embeds[0].toJSON().fields).toEqual([{ name: "Requested by", value: "<@other>" }]);
});

it("continues playback and future announcements after a Discord send failure", async () => {
  const { service, guild, send, client } = setup();
  send.mockRejectedValueOnce(new Error("missing permission"));
  await service.request(guild, "requests", "user", "one");
  mocked.events!.started(requestId(0));
  await vi.waitFor(() => expect(client.logger.warn).toHaveBeenCalled());
  await service.request(guild, "requests", "user", "two");
  await service.action(guild, "requests", "user", "skip");
  mocked.events!.started(requestId(1));
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
});

it("cleans processed requests and acknowledgments after 15 seconds", async () => {
  vi.useFakeTimers();
  try {
    const { service, guild } = setup();
    const deleteRequest = vi.fn().mockResolvedValue(undefined);
    const deleteReply = vi.fn().mockResolvedValue(undefined);
    await service.onMessage({ guild, guildId: "guild", channelId: "requests", author: { id: "user", bot: false }, content: "song",
      reply: vi.fn().mockResolvedValue({ delete: deleteReply }), delete: deleteRequest } as unknown as Message);
    expect(deleteRequest).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(deleteRequest).toHaveBeenCalledOnce();
    expect(deleteReply).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it("DMs only the current requester on track start, with artwork and a lounge link", async () => {
  const { service, guild, client, dm } = setup();
  const song = track(); song.info.artworkUrl = "https://example.com/art.jpg";
  mocked.resolve.mockResolvedValue({ loadType: LoadType.SEARCH, data: [song] });
  await service.request(guild, "requests", "requester", "song");
  expect(dm).not.toHaveBeenCalled();
  mocked.events!.started(requestId(0));
  mocked.events!.started(requestId(0));
  await vi.waitFor(() => expect(dm).toHaveBeenCalledOnce());
  expect(client.users.fetch).toHaveBeenCalledWith("requester");
  const payload = dm.mock.calls[0][0];
  expect(payload.embeds[0].toJSON()).toMatchObject({ title: "🎵 Your song is playing", image: { url: song.info.artworkUrl } });
  expect(payload.components[0].toJSON().components[0].url).toBe("https://discord.com/channels/guild/requests");
});

it("continues playback and updates the public card when the requester blocks DMs", async () => {
  const { service, guild, dm, send } = setup();
  dm.mockRejectedValue({ code: 50007 });
  await service.request(guild, "requests", "user", "song");
  mocked.events!.started(requestId(0));
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(mocked.player.stopTrack).not.toHaveBeenCalled();
  await service.action(guild, "requests", "user", "pause");
  expect(mocked.player.setPaused).toHaveBeenCalledWith(true);
});

it("resumes a rebooted song at the frozen shutdown offset without consuming downtime", async () => {
  const first = setup();
  const song = track("long song"); song.info.length = 240_000;
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [song] });
  await first.service.request(first.guild, "requests", "user", "song");
  mocked.player.position = 100_000;
  mocked.freezePosition.mockResolvedValueOnce(123_456);
  await first.service.stop();
  const saved = structuredClone(first.storage.save.mock.lastCall![1]) as MusicState;
  expect(saved.position).toBe(123_456);
  expect(saved.paused).toBe(false);
  mocked.connected = false;
  const restarted = setup(saved);
  await restarted.service.initialize();
  restarted.service.start();
  await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenLastCalledWith(expect.objectContaining({ position: 123_456, paused: false })));
  expect(song.info.length - saved.position).toBe(116_544);
});

it("retains the cached offset if final position capture fails", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "user", "song");
  mocked.player.position = 650;
  mocked.freezePosition.mockRejectedValueOnce(new Error("Lavalink down"));
  await service.stop();
  expect(storage.save).toHaveBeenLastCalledWith("guild", expect.objectContaining({ position: 650, paused: false }));
});

it.each(["clear", "stop"] as const)("restricts %s to the configured owner role and rechecks role changes", async (action) => {
  const { service, guild, user, storage } = setup();
  await service.request(guild, "requests", "requester", "one");
  await service.request(guild, "requests", "requester", "two");
  user.roles.cache.clear();
  const saves = storage.save.mock.calls.length;
  await expect(service.action(guild, "requests", "requester", action)).rejects.toThrow("Owner role");
  expect(storage.save).toHaveBeenCalledTimes(saves);
  user.roles.cache.set("owner-role", {});
  await service.action(guild, "requests", "different-user", action);
  expect(guild.members.fetch).toHaveBeenCalledWith({ user: "different-user", force: true });
  expect(service.describeQueue()).toContain("Waiting: 0");
  user.roles.cache.clear();
  await expect(service.action(guild, "requests", "different-user", action)).rejects.toThrow("Owner role");
});

it("denies owner controls when OWNER_ROLE_ID is missing", async () => {
  const { service, guild } = setup();
  vi.stubEnv("OWNER_ROLE_ID", "");
  await expect(service.action(guild, "requests", "user", "clear")).rejects.toThrow("OWNER_ROLE_ID");
});

it("retries a late Lavalink node every ten seconds and restores the same song position", async () => {
  vi.useFakeTimers();
  try {
    const saved: MusicState = { current: { id: "restore", requester: "user", track: track("saved") },
      queue: [{ id: "next", requester: "user", track: track("next") }], position: 450, paused: false, volume: 30 };
    const { service, storage } = setup(saved);
    await service.initialize();
    mocked.available = false;
    service.start();
    await vi.advanceTimersByTimeAsync(5_000);
    mocked.available = true;
    mocked.events!.ready();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(mocked.player.playTrack).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ position: 450, track: expect.objectContaining({ encoded: "saved" }) }));
    mocked.events!.failed("restore");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(storage.save.mock.calls.at(-1)?.[1]).toMatchObject({ current: { id: "restore" }, position: 450, queue: [{ id: "next" }] });
    expect(mocked.player.playTrack.mock.calls.every(([options]) => options.track.encoded === "saved")).toBe(true);
    mocked.events!.started("restore");
    mocked.events!.ended("restore");
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.player.playTrack.mock.calls.at(-1)?.[0].track.encoded).toBe("next");
    await service.stop();
  } finally { vi.useRealTimers(); }
});

it("waits ten seconds after a failed recovery completes, without overlapping attempts", async () => {
  vi.useFakeTimers();
  try {
    const { service } = setup();
    let rejectJoin!: (error: Error) => void;
    mocked.join.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectJoin = reject; }));
    service.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocked.join).toHaveBeenCalledTimes(1);
    rejectJoin(new Error("not ready"));
    await vi.advanceTimersByTimeAsync(0);
    mocked.events!.ready();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(mocked.join).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocked.join).toHaveBeenCalledTimes(2);
    await service.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocked.join).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it.each([true, false])("preserves an already-playing song and position on interruption (identified=%s)", async (identified) => {
  vi.useFakeTimers();
  try {
    const { service, guild, storage } = setup();
    await service.request(guild, "requests", "user", "song");
    await service.request(guild, "requests", "user", "next");
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    const id = requestId(0);
    mocked.events!.started(id);
    mocked.player.position = 650;
    mocked.events!.failed(identified ? id : undefined);
    mocked.player.position = 0;
    // Dev note: A broken playback ending late does not get a second bite of the queue.
    mocked.events!.ended(id);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
    expect(mocked.player.playTrack.mock.calls[1][0]).toMatchObject({ position: 650, track: { userData: { requestId: id } } });
    expect(storage.save.mock.calls.at(-1)?.[1]).toMatchObject({ current: { id }, position: 650, queue: [expect.any(Object)] });
    mocked.events!.started(id);
    mocked.events!.ended(id);
    await vi.advanceTimersByTimeAsync(0);
    expect(requestId(2)).not.toBe(id);
    await service.stop();
  } finally { vi.useRealTimers(); }
});

it("detects silent stalls and retries the same song from its last position", async () => {
  vi.useFakeTimers();
  try {
    const { service, guild, storage } = setup();
    await service.request(guild, "requests", "user", "song");
    await service.request(guild, "requests", "other", "next");
    mocked.events!.started(requestId(0));
    mocked.player.position = 650;
    service.start();
    await vi.advanceTimersByTimeAsync(35_000);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
    expect(mocked.player.playTrack.mock.lastCall![0]).toMatchObject({ position: 650, track: { userData: { requestId: requestId(0) } } });
    expect(storage.save.mock.lastCall![1]).toMatchObject({ position: 650, queue: [expect.objectContaining({ requester: "other" })] });
    await service.stop();
  } finally { vi.useRealTimers(); }
});

it("shows the latest Lavalink position in the now-playing progress bar", async () => {
  const { service, guild } = setup();
  const song = track("Long Song");
  song.info.length = 240_000;
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.SEARCH, data: [song] });
  await service.request(guild, "requests", "user", "song");
  mocked.player.position = 90_000;

  const description = service.nowPlayingMessage().embeds[0].toJSON().description;
  expect(description).toContain("━━━━━━━●");
  expect(description).toContain("**1:30**");
  expect(description).toContain("**4:00**");
});

it("recovers when playback is accepted but never starts", async () => {
  vi.useFakeTimers();
  try {
    const { service, guild } = setup();
    mocked.player.playTrack.mockResolvedValueOnce(undefined);
    await service.request(guild, "requests", "user", "song");
    service.start();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
    expect(requestId(1)).toBe(requestId(0));
    await service.stop();
  } finally { vi.useRealTimers(); }
});

it("does not restart paused or steadily progressing songs", async () => {
  vi.useFakeTimers();
  try {
    const { service, guild } = setup();
    await service.request(guild, "requests", "user", "song");
    service.start();
    for (let step = 1; step <= 12; step++) {
      mocked.player.position = step * 5_000;
      await vi.advanceTimersByTimeAsync(5_000);
    }
    await service.action(guild, "requests", "user", "pause");
    await vi.advanceTimersByTimeAsync(90_000);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
    await service.action(guild, "requests", "user", "resume");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
    await service.stop();
  } finally { vi.useRealTimers(); }
});

it("does not postpone recovery for duplicate failure events", async () => {
  vi.useFakeTimers();
  try {
    const { service, guild } = setup();
    await service.request(guild, "requests", "user", "song");
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    mocked.events!.failed(requestId(0));
    await vi.advanceTimersByTimeAsync(5_000);
    mocked.events!.failed(requestId(0));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mocked.player.playTrack).toHaveBeenCalledTimes(2);
    await service.stop();
  } finally { vi.useRealTimers(); }
});

it("allows authorized saved-queue controls during a Lavalink outage", async () => {
  const { service, guild, storage } = setup();
  await service.request(guild, "requests", "user", "song");
  await service.request(guild, "requests", "other", "next");
  mocked.available = false;
  mocked.events!.failed(requestId(0));
  expect(await service.action(guild, "requests", "other", "skip")).toContain("Your vote to skip is counted");
  await service.action(guild, "requests", "user", "skip");
  expect(storage.save.mock.lastCall![1]).toMatchObject({ current: { requester: "other" }, position: 0, queue: [] });
  expect(mocked.player.playTrack).toHaveBeenCalledTimes(1);
  await service.action(guild, "requests", "user", "clear");
  await service.action(guild, "requests", "user", "stop");
  expect(storage.save.mock.lastCall![1]).toMatchObject({ current: undefined, queue: [] });
});

it("leaves a stale voice channel left over from a restart before joining again", async () => {
  const { service, me, shardSend } = setup();
  me.voice.channelId = "voice";
  await service.waitUntilReady();
  expect(shardSend).toHaveBeenCalledWith({ op: 4, d: { guild_id: "guild", channel_id: null, self_mute: false, self_deaf: false } });
  expect(mocked.join).toHaveBeenCalledOnce();
  expect(shardSend.mock.invocationCallOrder[0]).toBeLessThan(mocked.join.mock.invocationCallOrder[0]);
});

it("keeps retrying the startup join, logs why it failed once, and logs when it gets in", async () => {
  vi.useFakeTimers();
  try {
    const { service, client } = setup();
    mocked.join.mockRejectedValueOnce(new Error("The voice connection is not established in 15 seconds")).mockRejectedValueOnce(new Error("The voice connection is not established in 15 seconds"));
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.logger.warn).toHaveBeenCalledWith(expect.stringContaining("not established in 15 seconds"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.logger.warn.mock.calls.map((call: unknown[]) => String(call[0])).filter((message) => message.includes("could not join"))).toEqual([expect.stringContaining("attempt 1")]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocked.join).toHaveBeenCalledTimes(3);
    expect(client.logger.info).toHaveBeenCalledWith(expect.stringContaining("after 2 failed attempts"));
  } finally { vi.useRealTimers(); }
});

it("checks again when the music guild isn't loaded yet at startup", async () => {
  vi.useFakeTimers();
  try {
    const { service, client } = setup();
    const guild = client.guilds.cache.get("guild")!;
    client.guilds.cache.delete("guild");
    service.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocked.join).not.toHaveBeenCalled();
    client.guilds.cache.set("guild", guild);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocked.join).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it("lets other listeners vote to skip; the song skips once half of the listeners agree", async () => {
  const { service, guild } = setup();
  await service.request(guild, "requests", "owner", "one");
  await service.request(guild, "requests", "user", "two");
  expect(await service.action(guild, "requests", "other", "skip")).toBe("Your vote to skip is counted: 1 of 2 votes.");
  expect(await service.action(guild, "requests", "other", "skip")).toBe("You already voted to skip this song: 1 of 2 votes.");
  expect(service.describeQueue()).toContain("Waiting: 1");
  expect(await service.action(guild, "requests", "third", "skip")).toBe("Skipped by vote: 2 of 4 listeners agreed.");
  expect(service.describeQueue()).toContain("Waiting: 0");
  // A new song starts a new ballot.
  expect(await service.action(guild, "requests", "other", "skip")).toBe("Your vote to skip is counted: 1 of 2 votes.");
});

it("counts only people in the music channel who can hear it, and drops votes of members who left", async () => {
  const { service, guild } = setup();
  (guild as unknown as { voiceStates: { cache: unknown } }).voiceStates.cache = listenerStates(["owner", "other", "third"], [
    { id: "bot", bot: true }, { id: "deafened", deaf: true }, { id: "elsewhere", channelId: "other-voice" },
  ]);
  await service.request(guild, "requests", "owner", "one");
  await service.request(guild, "requests", "owner", "two");
  expect(await service.action(guild, "requests", "other", "skip")).toBe("Your vote to skip is counted: 1 of 2 votes.");
  (guild as unknown as { voiceStates: { cache: unknown } }).voiceStates.cache = listenerStates(["owner", "third", "fourth"]);
  expect(await service.action(guild, "requests", "third", "skip")).toBe("Your vote to skip is counted: 1 of 2 votes.");
  expect(await service.action(guild, "requests", "fourth", "skip")).toBe("Skipped by vote: 2 of 3 listeners agreed.");
});

it("gives the DJ role every control, read fresh on each press", async () => {
  const { service, guild, user } = setup(undefined, { djRoleId: "dj-role" });
  vi.stubEnv("OWNER_ROLE_ID", "");
  user.roles.cache.clear();
  user.roles.cache.set("dj-role", {});
  await service.request(guild, "requests", "owner", "one");
  await service.request(guild, "requests", "owner", "two");
  await service.request(guild, "requests", "owner", "three");
  await service.action(guild, "requests", "dj", "pause");
  await service.action(guild, "requests", "dj", "volume", 40);
  expect(mocked.player.setGlobalVolume).toHaveBeenLastCalledWith(40);
  expect(await service.action(guild, "requests", "dj", "skip")).toBeUndefined();
  expect(service.describeQueue()).toContain("Waiting: 1");
  await service.action(guild, "requests", "dj", "clear");
  expect(service.describeQueue()).toContain("Waiting: 0");
  user.roles.cache.clear();
  await expect(service.action(guild, "requests", "dj", "pause")).rejects.toThrow("or a DJ");
  await expect(service.action(guild, "requests", "dj", "stop")).rejects.toThrow("Owner role or the DJ role");
  expect(await service.action(guild, "requests", "dj", "skip")).toContain("Your vote to skip is counted");
});

it("queues a saved playlist with the same limits and lists only requested songs for saving (#75)", async () => {
  const { service, guild } = setup();
  expect(service.requestedTracks()).toEqual([]);
  expect(await service.enqueue(guild, "requests", "user", [track("a"), track("b")])).toBe("Added 2 songs to the queue.");
  expect(service.requestedTracks().map((entry) => entry.info.title)).toEqual(["a", "b"]);
  await expect(service.enqueue(guild, "requests", "user", [track("c"), track("d")])).rejects.toThrow("3-song limit");
  await expect(service.enqueue(guild, "requests", "user", [])).rejects.toThrow("no songs");
  await expect(service.enqueue(guild, "elsewhere", "user", [track("c")])).rejects.toThrow("music request channel");
});

it("imports as many songs as fit, in order, and loads outside the playback chain (#111)", async () => {
  const { service, guild } = setup();
  expect(await service.enqueueAsManyAsFit(guild, "requests", "user", [track("a"), track("b"), track("c"), track("d")])).toEqual({ added: 3, noRoom: 1 });
  expect(service.requestedTracks().map((entry) => entry.info.title)).toEqual(["a", "b", "c"]);
  await expect(service.enqueueAsManyAsFit(guild, "requests", "user", [track("e")])).rejects.toThrow("queue is full");
  await expect(service.enqueueAsManyAsFit(guild, "requests", "user", [])).rejects.toThrow("no songs");
  await expect(service.enqueueAsManyAsFit(guild, "elsewhere", "user", [track("e")])).rejects.toThrow("music request channel");
  mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.EMPTY, data: {} });
  await expect(service.load("scsearch:x")).resolves.toEqual({ loadType: LoadType.EMPTY, data: {} });
  mocked.available = false;
  await expect(service.load("scsearch:x")).rejects.toThrow("reconnecting");
});

describe("restart recovery (#60)", () => {
  const savedQueue = (): MusicState => ({
    current: { id: "saved-current", requester: "owner", track: track("Saved Current") },
    queue: [{ id: "saved-next", requester: "other", track: track("Saved Next") }, { id: "saved-last", requester: "user", track: track("Saved Last") }],
    position: 450, paused: false, volume: 40,
  });
  /** Puts exactly these members (and the bot) in the music channel, as Discord reports them with the guild after a restart. */
  function inChannel(guild: Guild, ids: string[]): void {
    (guild as unknown as { voiceStates: { cache: unknown } }).voiceStates.cache = listenerStates(ids, [{ id: "bot", bot: true }, { id: "elsewhere", channelId: "other-voice" }]);
  }

  it("rejoins and resumes the saved song at its position, with the whole queue, when its requesters are still listening", async () => {
    const { service, storage, client } = setup(savedQueue());
    await service.initialize();
    service.start();
    await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ position: 450, track: expect.objectContaining({ encoded: "Saved Current" }) })));
    expect(mocked.join).toHaveBeenCalledWith("guild", "voice", 0);
    expect(mocked.player.setGlobalVolume).toHaveBeenCalledWith(40);
    expect(service.describeQueue()).toContain("Saved Next");
    expect(service.describeQueue()).toContain("Saved Last");
    expect(storage.save).not.toHaveBeenCalled();
    expect(client.logger.info).toHaveBeenCalledWith(expect.stringContaining("Resuming the saved music queue after the restart: 3 songs"));
  });

  it("resumes nothing when the music channel is empty, and clears the saved queue so it never plays later", async () => {
    const { service, storage, guild, client } = setup(savedQueue());
    inChannel(guild, []);
    await service.initialize();
    service.start();
    await vi.waitFor(() => expect(storage.save).toHaveBeenCalled());
    await vi.waitFor(() => expect(mocked.join).toHaveBeenCalled());
    expect(mocked.player.playTrack).not.toHaveBeenCalled();
    expect(storage.save.mock.calls[0]![1]).toMatchObject({ current: undefined, queue: [], position: 0, paused: false });
    expect(client.logger.info).toHaveBeenCalledWith(expect.stringContaining("Nobody who queued the 3 saved songs is in the music channel"));
  });

  it("plays waiting music instead of the saved song when nobody who queued it is back", async () => {
    mocked.resolve.mockResolvedValueOnce({ loadType: LoadType.PLAYLIST, data: { tracks: [track("Waiting One")] } });
    const { service, guild } = setup(savedQueue(), { idlePlaylistUrl: "https://example.com/album" });
    inChannel(guild, ["someone-new"]);
    await service.initialize();
    service.start();
    await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(1));
    expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ track: expect.objectContaining({ encoded: "Waiting One" }) }));
  });

  it("drops only the songs of members who left while the bot was down; the next present member's song starts from the top", async () => {
    const { service, storage, guild } = setup(savedQueue());
    inChannel(guild, ["user"]);
    await service.initialize();
    service.start();
    await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ position: 0, track: expect.objectContaining({ encoded: "Saved Last" }) })));
    expect(mocked.player.playTrack.mock.calls.some(([options]) => ["Saved Current", "Saved Next"].includes(options.track.encoded))).toBe(false);
    expect(storage.save.mock.calls[0]![1]).toMatchObject({ current: undefined, queue: [{ id: "saved-last" }], position: 0 });
  });

  it("keeps the saved song at its position and drops absent members' queued songs", async () => {
    const { service, storage, guild } = setup(savedQueue());
    inChannel(guild, ["owner"]);
    await service.initialize();
    service.start();
    await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ position: 450, track: expect.objectContaining({ encoded: "Saved Current" }) })));
    expect(storage.save.mock.calls[0]![1]).toMatchObject({ current: { id: "saved-current" }, queue: [], position: 450 });
  });

  it("plays nothing and checks again on the next attempt when the cleaned queue cannot be saved", async () => {
    vi.useFakeTimers();
    try {
      const { service, storage, guild } = setup(savedQueue());
      inChannel(guild, ["user"]);
      storage.save.mockRejectedValueOnce(new Error("database down"));
      await service.initialize();
      service.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(mocked.player.playTrack).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocked.player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ track: expect.objectContaining({ encoded: "Saved Last" }) }));
      expect(mocked.player.playTrack.mock.calls.some(([options]) => options.track.encoded === "Saved Current")).toBe(false);
      await service.stop();
    } finally { vi.useRealTimers(); }
  });

  it("checks only once: later departures use the normal leave rule", async () => {
    const { service, storage, guild } = setup(savedQueue());
    await service.initialize();
    service.start();
    await vi.waitFor(() => expect(mocked.player.playTrack).toHaveBeenCalledTimes(1));
    await service.onVoiceState(voiceState(guild, "other", "voice"), voiceState(guild, "other", null));
    expect(storage.save.mock.calls.at(-1)?.[1]).toMatchObject({ current: { id: "saved-current" }, queue: [{ id: "saved-last" }] });
    inChannel(guild, []);
    mocked.events!.ready();
    await vi.waitFor(() => expect(mocked.player.playTrack.mock.calls.length).toBeGreaterThanOrEqual(1));
    expect(service.describeQueue()).toContain("Saved Current");
  });
});
