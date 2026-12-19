import type { ChatInputCommandInteraction, Guild } from "discord.js";
import type { Pool } from "pg";
import type { Track } from "shoukaku";
import { describe, expect, it, vi } from "vitest";

import { MusicPlaylistRepository, type MusicPlaylistStorage, type SavedPlaylist } from "../../../src/infrastructure/database/music/MusicPlaylistRepository.js";
import type { MusicService } from "../../../src/modules/music/MusicService.js";
import { runPlaylistCommand } from "../../../src/modules/music/musicPlaylistActions.js";
import { MAX_PLAYLISTS, PLAYLIST_RULES, describePlaylists, newShareCode, normalizePlaylistName, parseShareCode } from "../../../src/modules/music/musicPlaylists.js";

const song = (title: string): Track => ({ encoded: title, info: { title, author: "Artist", identifier: title, isSeekable: true, isStream: false, length: 1000, position: 0, sourceName: "soundcloud" }, pluginInfo: {} });
const playlist = (overrides: Partial<SavedPlaylist> = {}): SavedPlaylist => ({ id: 1, guildId: "g", ownerId: "me", name: "Road trip", code: "K7QM2P", trackCount: 2, updatedAt: new Date(0), ...overrides });

describe("saved playlist rules (#75)", () => {
  it("cleans names and refuses empty, long or mention-like ones", () => {
    expect(normalizePlaylistName("  Road   trip ")).toBe("Road trip");
    expect(normalizePlaylistName("")).toBeNull();
    expect(normalizePlaylistName("x".repeat(41))).toBeNull();
    expect(normalizePlaylistName("<@123>")).toBeNull();
    expect(normalizePlaylistName("`code`")).toBeNull();
  });

  it("makes six-character codes without look-alike characters and reads them case-insensitively", () => {
    for (let index = 0; index < 50; index++) expect(newShareCode()).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(newShareCode(() => 0)).toBe("AAAAAA");
    expect(parseShareCode(" k7qm2p ")).toBe("K7QM2P");
    expect(parseShareCode("K7QM2O")).toBeNull();
    expect(parseShareCode("Road trip")).toBeNull();
    expect(PLAYLIST_RULES.maxPerMember).toBe(MAX_PLAYLISTS);
  });

  it("lists playlists with their codes", () => {
    expect(describePlaylists([])).toContain("no saved playlists");
    const text = describePlaylists([playlist(), playlist({ name: "Solo", trackCount: 1, code: "AAAAAA" })]);
    expect(text).toContain("**Your playlists (2 of 10)**");
    expect(text).toContain("- **Road trip** · 2 songs · code `K7QM2P`");
    expect(text).toContain("- **Solo** · 1 song · code `AAAAAA`");
  });
});

describe("saved playlist storage (#75)", () => {
  function pool(rows: { count?: string; updated?: unknown[]; inserted?: unknown[]; insertError?: unknown[] }) {
    const insertErrors = [...(rows.insertError ?? [])];
    const query = vi.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>((sql) => {
      if (sql.startsWith("UPDATE")) return Promise.resolve({ rows: rows.updated ?? [] });
      if (sql.startsWith("SELECT COUNT")) return Promise.resolve({ rows: [{ count: rows.count ?? "0" }] });
      if (sql.startsWith("INSERT")) {
        const error = insertErrors.shift();
        return error ? Promise.reject(error) : Promise.resolve({ rows: rows.inserted ?? [] });
      }
      return Promise.resolve({ rows: [] });
    });
    const release = vi.fn();
    return { query, release, pool: { query, connect: vi.fn().mockResolvedValue({ query, release }) } as unknown as Pool };
  }
  const row = { id: "1", guild_id: "g", owner_id: "me", name: "Road trip", code: "AAAAAA", track_count: 1, updated_at: new Date(0) };
  const rules = { maxPerMember: 10, newCode: () => "AAAAAA" };

  it("creates its table idempotently with one name per member and unique codes", async () => {
    const { pool: p, query } = pool({});
    await new MusicPlaylistRepository(p, rules).initialize();
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_music_playlists");
    expect(sql).toContain("code TEXT NOT NULL UNIQUE");
    expect(sql).toContain("UNIQUE (guild_id, owner_id, name_key)");
  });

  it("replaces a playlist of the same name and keeps its code, under a per-member lock", async () => {
    const { pool: p, query } = pool({ updated: [row] });
    const result = await new MusicPlaylistRepository(p, rules).save("g", "me", "ROAD TRIP", [song("a")]);
    expect(result).toMatchObject({ kind: "saved", replaced: true, playlist: { code: "AAAAAA" } });
    expect(query.mock.calls.map((call) => String(call[0]).split(" ")[0])).toEqual(["BEGIN", "SELECT", "UPDATE", "COMMIT"]);
    expect(query.mock.calls[1]![1]).toEqual(["music-playlists:g:me"]);
    expect(query.mock.calls[2]![1]![2]).toBe("road trip");
  });

  it("refuses an eleventh playlist and inserts below the limit", async () => {
    const full = pool({ count: "10" });
    expect(await new MusicPlaylistRepository(full.pool, rules).save("g", "me", "New", [song("a")])).toEqual({ kind: "limit" });
    expect(full.query.mock.calls.some((call) => String(call[0]).startsWith("INSERT"))).toBe(false);
    const room = pool({ count: "9", inserted: [row] });
    expect(await new MusicPlaylistRepository(room.pool, rules).save("g", "me", "New", [song("a")])).toMatchObject({ kind: "saved", replaced: false });
  });

  it("retries a share code clash with a new code", async () => {
    const clash = Object.assign(new Error("duplicate"), { code: "23505", constraint: "bot_music_playlists_code_key" });
    const { pool: p, release } = pool({ inserted: [row], insertError: [clash] });
    const codes = ["AAAAAA", "BBBBBB"];
    const result = await new MusicPlaylistRepository(p, { maxPerMember: 10, newCode: () => codes.shift()! }).save("g", "me", "New", [song("a")]);
    expect(result).toMatchObject({ kind: "saved" });
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("finds the member's own name before a code and drops malformed saved tracks", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ ...row, tracks: [song("a"), { encoded: 3 }], own: true }] });
    const found = await new MusicPlaylistRepository({ query } as unknown as Pool, rules).find("g", "me", "Road Trip", "K7QM2P");
    expect(String(query.mock.calls[0]![0])).toContain("ORDER BY own DESC");
    expect(query.mock.calls[0]![1]).toEqual(["g", "me", "road trip", "K7QM2P"]);
    expect(found?.tracks).toEqual([song("a")]);
  });
});

describe("/music playlist (#75)", () => {
  function fixture(sub: string, options: Record<string, string>, queued: Track[] = [song("a"), song("b")]) {
    const storage: MusicPlaylistStorage & { [key: string]: unknown } = {
      initialize: vi.fn(),
      save: vi.fn().mockResolvedValue({ kind: "saved", playlist: playlist({ trackCount: queued.length }), replaced: false }),
      list: vi.fn().mockResolvedValue([playlist()]),
      find: vi.fn().mockResolvedValue({ ...playlist({ ownerId: "friend" }), tracks: [song("x")] }),
      remove: vi.fn().mockResolvedValue(true),
    };
    const service = {
      authorize: vi.fn().mockResolvedValue(undefined),
      waitUntilReady: vi.fn().mockResolvedValue(undefined),
      requestedTracks: vi.fn().mockReturnValue(queued),
      enqueue: vi.fn().mockResolvedValue("Added **x**."),
    };
    const interaction = {
      guild: { id: "g" } as Guild, channelId: "requests", user: { id: "me" },
      options: { getSubcommand: () => sub, getString: (name: string) => options[name] ?? null },
    };
    return { storage, service, run: () => runPlaylistCommand(interaction as unknown as ChatInputCommandInteraction, service as unknown as MusicService, storage) };
  }

  it("saves the requested songs under a clean name and shows the share code", async () => {
    const f = fixture("save", { name: " Road  trip " });
    expect(await f.run()).toBe("Saved **Road trip** with 2 songs. Share code: `K7QM2P`");
    expect(f.storage.save).toHaveBeenCalledWith("g", "me", "Road trip", [song("a"), song("b")]);
    expect(f.service.authorize).toHaveBeenCalledWith(expect.anything(), "requests", "me", false);
  });

  it("refuses to save an empty queue, a bad name or past the limit", async () => {
    await expect(fixture("save", { name: "Empty" }, []).run()).rejects.toThrow("Nothing is queued");
    await expect(fixture("save", { name: "<@1>" }).run()).rejects.toThrow("Playlist names");
    const full = fixture("save", { name: "New" });
    (full.storage.save as ReturnType<typeof vi.fn>).mockResolvedValue({ kind: "limit" });
    await expect(full.run()).rejects.toThrow("already have 10 playlists");
  });

  it("plays a shared playlist by code from the voice channel and names who shared it", async () => {
    const f = fixture("play", { playlist: "k7qm2p" });
    expect(await f.run()).toBe("Playing **Road trip** from <@friend>.\nAdded **x**.");
    expect(f.service.authorize).toHaveBeenCalledWith(expect.anything(), "requests", "me", true);
    expect(f.storage.find).toHaveBeenCalledWith("g", "me", "k7qm2p", "K7QM2P");
    expect(f.service.enqueue).toHaveBeenCalledWith(expect.anything(), "requests", "me", [song("x")]);
  });

  it("says so when nothing matches, and deletes only the member's own playlist", async () => {
    const missing = fixture("play", { playlist: "Nope" });
    (missing.storage.find as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    await expect(missing.run()).rejects.toThrow("No playlist of yours");
    expect(missing.service.enqueue).not.toHaveBeenCalled();
    const removed = fixture("delete", { name: "Road trip" });
    expect(await removed.run()).toBe("Deleted **Road trip**.");
    expect(removed.storage.remove).toHaveBeenCalledWith("g", "me", "Road trip");
    expect(await fixture("list", {}).run()).toContain("code `K7QM2P`");
  });
});
