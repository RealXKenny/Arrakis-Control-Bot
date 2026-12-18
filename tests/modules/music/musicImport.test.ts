import type { ChatInputCommandInteraction, Guild } from "discord.js";
import { LoadType, type LavalinkResponse, type Track } from "shoukaku";
import { describe, expect, it, vi } from "vitest";

import type { MusicPlaylistStorage } from "../../../src/infrastructure/database/music/MusicPlaylistRepository.js";
import type { MusicService } from "../../../src/modules/music/MusicService.js";
import { IMPORT_LIMIT, LISTED_MISSING, checkMirroredTracks, describeImport, loadedPlaylist, mirrorQuery, playlistLink } from "../../../src/modules/music/musicImport.js";
import { runPlaylistCommand } from "../../../src/modules/music/musicPlaylistActions.js";

const song = (title: string, sourceName = "spotify", author = "Artist"): Track => ({
  encoded: title, info: { title, author, identifier: title, isSeekable: true, isStream: false, length: 1000, position: 0, sourceName }, pluginInfo: {},
});
const playlistResult = (tracks: Track[], totalTracks?: number, name = "Road trip"): LavalinkResponse =>
  ({ loadType: LoadType.PLAYLIST, data: { info: { name, selectedTrack: -1 }, pluginInfo: totalTracks === undefined ? {} : { totalTracks }, tracks } }) as LavalinkResponse;
const found: LavalinkResponse = { loadType: LoadType.SEARCH, data: [song("copy", "soundcloud")] };
const none: LavalinkResponse = { loadType: LoadType.SEARCH, data: [] };

describe("playlist links (#111)", () => {
  it("accepts playlist and album links from supported sources", () => {
    for (const link of [
      "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
      "https://open.spotify.com/album/1LwWQxFI1bS42McjRrQlRw",
      "https://music.apple.com/us/playlist/chill/pl.123",
      "https://www.deezer.com/en/playlist/123",
      "https://soundcloud.com/artist/sets/mix",
      "https://www.youtube.com/playlist?list=PL123",
      "https://www.youtube.com/watch?v=abc&list=PL123",
      "https://artist.bandcamp.com/album/record",
    ]) expect(playlistLink(` ${link} `)).toBe(new URL(link).toString());
  });

  it("refuses single songs, other hosts and unsafe links", () => {
    expect(() => playlistLink("https://open.spotify.com/track/abc")).toThrow("single song");
    expect(() => playlistLink("https://www.youtube.com/watch?v=abc")).toThrow("single song");
    expect(() => playlistLink("https://soundcloud.com/artist/song")).toThrow("single song");
    for (const bad of ["http://open.spotify.com/playlist/x", "https://evil.example/playlist/x", "https://user:pass@open.spotify.com/playlist/x", "https://open.spotify.com:8443/playlist/x", "not a link", "https://open.spotify.com.evil.example/playlist/x"]) {
      expect(() => playlistLink(bad)).toThrow("Paste a playlist or album link");
    }
  });
});

describe("loading a playlist (#111)", () => {
  it("takes at most 200 songs and counts the rest and unloaded ones", () => {
    const tracks = Array.from({ length: 250 }, (_, index) => song(`s${index}`));
    const loaded = loadedPlaylist(playlistResult(tracks));
    expect(loaded.tracks).toHaveLength(IMPORT_LIMIT);
    expect(loaded.tracks[0]!.info.title).toBe("s0");
    expect(loaded).toMatchObject({ name: "Road trip", overLimit: 50, unloaded: 0 });
    expect(loadedPlaylist(playlistResult(tracks.slice(0, 10), 12))).toMatchObject({ overLimit: 0, unloaded: 2 });
    expect(loadedPlaylist(playlistResult(tracks, 300))).toMatchObject({ overLimit: 100, unloaded: 0 });
    expect(loadedPlaylist(playlistResult(tracks.slice(0, 2), undefined, " "))).toMatchObject({ name: "Playlist" });
  });

  it("explains empty, failed and single-song loads", () => {
    expect(() => loadedPlaylist(undefined)).toThrow("empty, private");
    expect(() => loadedPlaylist({ loadType: LoadType.EMPTY, data: {} })).toThrow("empty, private");
    expect(() => loadedPlaylist(playlistResult([]))).toThrow("empty, private");
    expect(() => loadedPlaylist({ loadType: LoadType.ERROR, data: { message: "x", severity: "common", cause: "x" } } as LavalinkResponse)).toThrow("couldn't load that playlist");
    expect(() => loadedPlaylist({ loadType: LoadType.TRACK, data: song("one") })).toThrow("single song");
  });
});

describe("checking mirrored songs (#111)", () => {
  it("searches like LavaSrc's provider and drops only songs with no copy", async () => {
    const tracks = [song("Found"), song("Gone"), song("Direct", "soundcloud"), song("Unknown author", "applemusic", "unknown")];
    const search = vi.fn((query: string) => Promise.resolve(query.includes("Gone") ? none : found));
    const result = await checkMirroredTracks(tracks, search);
    expect(search.mock.calls.map(([query]) => query)).toEqual(["scsearch:Found Artist", "scsearch:Gone Artist", "scsearch:Unknown author"]);
    expect(result.playable.map((track) => track.info.title)).toEqual(["Found", "Direct", "Unknown author"]);
    expect(result.missing.map((track) => track.info.title)).toEqual(["Gone"]);
    expect(result.unchecked).toBe(0);
    expect(mirrorQuery(song("Title", "spotify", ""))).toBe("scsearch:Title");
  });

  it("keeps songs whose search failed or ran out of time", async () => {
    const failing = vi.fn((query: string) => query.includes("Boom") ? Promise.reject(new Error("down"))
      : query.includes("Err") ? Promise.resolve({ loadType: LoadType.ERROR, data: { message: "x", severity: "common", cause: "x" } } as LavalinkResponse)
        : Promise.resolve(found));
    const result = await checkMirroredTracks([song("Boom"), song("Err"), song("Ok")], failing);
    expect(result.playable).toHaveLength(3);
    expect(result.unchecked).toBe(2);

    let clock = 0;
    const slow = vi.fn(() => { clock += 1_000; return Promise.resolve(none); });
    const timed = await checkMirroredTracks([song("a"), song("b"), song("c")], slow, { concurrency: 1, deadlineMs: 1_500, now: () => clock });
    expect(slow).toHaveBeenCalledTimes(2);
    expect(timed.missing).toHaveLength(2);
    expect(timed.playable.map((track) => track.info.title)).toEqual(["c"]);
    expect(timed.unchecked).toBe(1);
  });

  it("never runs more searches at once than allowed", async () => {
    let running = 0;
    let peak = 0;
    const search = async () => {
      running++; peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return found;
    };
    await checkMirroredTracks(Array.from({ length: 20 }, (_, index) => song(`s${index}`)), search);
    expect(peak).toBe(4);
  });
});

describe("the import reply (#111)", () => {
  it("lists songs that were not found and every other shortfall", () => {
    const missing = Array.from({ length: LISTED_MISSING + 2 }, (_, index) => song(`Lost *${index}*`));
    const text = describeImport({ name: "Road trip", added: 40, noRoom: 5, missing, unchecked: 3, overLimit: 7, unloaded: 2 });
    expect(text.split("\n")).toEqual([
      "Imported **Road trip**: added 40 songs to the queue.",
      "The queue is full: 5 more songs were not added.",
      "Only the first 200 songs are imported; 7 were left out.",
      "2 songs in the playlist could not be loaded (removed or not available here).",
      `Not found (${LISTED_MISSING + 2}):`,
      ...missing.slice(0, LISTED_MISSING).map((_, index) => `- Lost \\*${index}\\* · Artist`),
      "…and 2 more.",
      "-# 3 songs could not be checked in time; they were added and are skipped if no copy is found when they play.",
    ]);
    expect(text.length).toBeLessThan(2_000);
    expect(describeImport({ name: "x".repeat(300), added: 1, noRoom: 0, missing: [], unchecked: 0, overLimit: 0, unloaded: 0 }))
      .toBe(`Imported **${"x".repeat(100)}**: added 1 song to the queue.`);
  });
});

describe("/music playlist import (#111)", () => {
  function fixture(link: string, result: LavalinkResponse, search: (query: string) => LavalinkResponse = () => found) {
    const service = {
      authorize: vi.fn().mockResolvedValue(undefined),
      waitUntilReady: vi.fn().mockResolvedValue(undefined),
      load: vi.fn((identifier: string) => Promise.resolve(identifier.startsWith("scsearch:") ? search(identifier) : result)),
      enqueueAsManyAsFit: vi.fn((_guild: unknown, _channel: string, _user: string, tracks: Track[]) => Promise.resolve({ added: tracks.length, noRoom: 0 })),
    };
    const interaction = {
      guild: { id: "g" } as Guild, channelId: "requests", user: { id: "me" },
      options: { getSubcommand: () => "import", getString: () => link },
    };
    const storage = {} as MusicPlaylistStorage;
    return { service, run: () => runPlaylistCommand(interaction as unknown as ChatInputCommandInteraction, service as unknown as MusicService, storage) };
  }

  it("queues the found songs as the member's requests and names the missing ones", async () => {
    const f = fixture("https://open.spotify.com/playlist/abc", playlistResult([song("One"), song("Two"), song("Three")]), (query) => (query.includes("Two") ? none : found));
    const text = await f.run();
    expect(text).toBe("Imported **Road trip**: added 2 songs to the queue.\nNot found (1):\n- Two · Artist");
    expect(f.service.authorize).toHaveBeenCalledWith(expect.anything(), "requests", "me", true);
    expect(f.service.enqueueAsManyAsFit.mock.calls[0]![3].map((track) => track.info.title)).toEqual(["One", "Three"]);
  });

  it("refuses bad links before loading, and a playlist with nothing found", async () => {
    const bad = fixture("https://open.spotify.com/track/abc", playlistResult([song("One")]));
    await expect(bad.run()).rejects.toThrow("single song");
    expect(bad.service.load).not.toHaveBeenCalled();
    const lost = fixture("https://open.spotify.com/playlist/abc", playlistResult([song("One")]), () => none);
    await expect(lost.run()).rejects.toThrow("None of the 1 songs");
    expect(lost.service.enqueueAsManyAsFit).not.toHaveBeenCalled();
  });

  it("runs one import at a time and frees the slot after a failure", async () => {
    let release!: () => void;
    const slow = fixture("https://open.spotify.com/playlist/abc", playlistResult([song("One")]));
    slow.service.waitUntilReady.mockReturnValueOnce(new Promise<undefined>((resolve) => { release = () => resolve(undefined); }));
    const first = slow.run();
    await vi.waitFor(() => expect(slow.service.waitUntilReady).toHaveBeenCalled());
    await expect(fixture("https://open.spotify.com/playlist/abc", playlistResult([song("One")])).run()).rejects.toThrow("Another playlist is being imported");
    release();
    await expect(first).resolves.toContain("added 1 song");
    const failing = fixture("https://open.spotify.com/playlist/abc", { loadType: LoadType.EMPTY, data: {} });
    await expect(failing.run()).rejects.toThrow("empty, private");
    await expect(fixture("https://open.spotify.com/playlist/abc", playlistResult([song("One")])).run()).resolves.toContain("added 1 song");
  });
});
