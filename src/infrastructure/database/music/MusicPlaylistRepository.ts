import type { Pool } from "pg";
import type { Track } from "shoukaku";

/** A saved playlist without its tracks. */
interface SavedPlaylist {
  id: number;
  guildId: string;
  ownerId: string;
  name: string;
  /** Share code anyone in the server can play it with. */
  code: string;
  trackCount: number;
  updatedAt: Date;
}

/** The rules the storage enforces, passed in by the music module that owns them. */
interface PlaylistRules {
  maxPerMember: number;
  newCode(): string;
}

type SaveResult = { kind: "saved"; playlist: SavedPlaylist; replaced: boolean } | { kind: "limit" };

interface MusicPlaylistStorage {
  initialize(): Promise<void>;
  /** Saves the tracks under the name, replacing the member's playlist of that name (case ignored). */
  save(guildId: string, ownerId: string, name: string, tracks: readonly Track[]): Promise<SaveResult>;
  list(guildId: string, ownerId: string): Promise<SavedPlaylist[]>;
  /** The member's own playlist with this name, else (when `code` is given) any playlist in the server with that code. */
  find(guildId: string, ownerId: string, name: string, code: string | null): Promise<(SavedPlaylist & { tracks: Track[] }) | null>;
  /** True when the member had a playlist with this name. */
  remove(guildId: string, ownerId: string, name: string): Promise<boolean>;
}

// Created by the initializer only (no numbered migration), like the other music table, so a rollback still starts.
// name_key is the lower-cased name: one playlist per name per member, whatever its case.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_music_playlists (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  tracks JSONB NOT NULL,
  track_count INTEGER NOT NULL CHECK (track_count > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (guild_id, owner_id, name_key)
);`;

interface PlaylistRow { id: string; guild_id: string; owner_id: string; name: string; code: string; track_count: number; updated_at: Date }
const COLUMNS = "id, guild_id, owner_id, name, code, track_count, updated_at";

const toPlaylist = (row: PlaylistRow): SavedPlaylist => ({
  id: Number(row.id), guildId: row.guild_id, ownerId: row.owner_id, name: row.name, code: row.code, trackCount: row.track_count, updatedAt: row.updated_at,
});

/** Only well-formed saved tracks are handed back to the player; anything else in the row is dropped. */
function validTracks(value: unknown): Track[] {
  if (!Array.isArray(value)) return [];
  return value.filter((track: unknown): track is Track => {
    const candidate = track as Partial<Track> | null;
    return typeof candidate?.encoded === "string" && typeof candidate.info?.title === "string" && typeof candidate.info.identifier === "string";
  });
}

const isUniqueViolation = (error: unknown, constraint: string): boolean =>
  (error as { code?: unknown; constraint?: unknown } | null)?.code === "23505" && String((error as { constraint?: unknown }).constraint ?? "").includes(constraint);

/** PostgreSQL storage for saved music playlists (#75). */
class MusicPlaylistRepository implements MusicPlaylistStorage {
  public constructor(private readonly pool: Pool, private readonly rules: PlaylistRules) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  /**
   * Saves under a per-member advisory lock, so two saves at once can't take a member past the limit. A new
   * playlist gets a fresh share code (a clash with another code is retried); replacing one keeps its code, so links
   * already shared keep working.
   */
  public async save(guildId: string, ownerId: string, name: string, tracks: readonly Track[]): Promise<SaveResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.saveOnce(guildId, ownerId, name, tracks);
      } catch (error) {
        if (attempt < 3 && isUniqueViolation(error, "code")) continue;
        throw error;
      }
    }
  }

  private async saveOnce(guildId: string, ownerId: string, name: string, tracks: readonly Track[]): Promise<SaveResult> {
    const connection = await this.pool.connect();
    let discard = false;
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`music-playlists:${guildId}:${ownerId}`]);
      const key = name.toLowerCase();
      const updated = await connection.query<PlaylistRow>(
        `UPDATE bot_music_playlists SET name = $4, tracks = $5::jsonb, track_count = $6, updated_at = NOW()
         WHERE guild_id = $1 AND owner_id = $2 AND name_key = $3 RETURNING ${COLUMNS}`,
        [guildId, ownerId, key, name, JSON.stringify(tracks), tracks.length],
      );
      if (updated.rows[0]) {
        await connection.query("COMMIT");
        return { kind: "saved", playlist: toPlaylist(updated.rows[0]), replaced: true };
      }
      const count = await connection.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_music_playlists WHERE guild_id = $1 AND owner_id = $2", [guildId, ownerId]);
      if (Number(count.rows[0]?.count ?? 0) >= this.rules.maxPerMember) {
        await connection.query("ROLLBACK");
        return { kind: "limit" };
      }
      const inserted = await connection.query<PlaylistRow>(
        `INSERT INTO bot_music_playlists (guild_id, owner_id, name, name_key, code, tracks, track_count)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7) RETURNING ${COLUMNS}`,
        [guildId, ownerId, name, key, this.rules.newCode(), JSON.stringify(tracks), tracks.length],
      );
      await connection.query("COMMIT");
      return { kind: "saved", playlist: toPlaylist(inserted.rows[0]!), replaced: false };
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => { discard = true; });
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  public async list(guildId: string, ownerId: string): Promise<SavedPlaylist[]> {
    const result = await this.pool.query<PlaylistRow>(`SELECT ${COLUMNS} FROM bot_music_playlists WHERE guild_id = $1 AND owner_id = $2 ORDER BY name_key`, [guildId, ownerId]);
    return result.rows.map(toPlaylist);
  }

  public async find(guildId: string, ownerId: string, name: string, code: string | null): Promise<(SavedPlaylist & { tracks: Track[] }) | null> {
    // The member's own name wins over a code, so a playlist named like a code still plays their own.
    const result = await this.pool.query<PlaylistRow & { tracks: unknown; own: boolean }>(
      `SELECT ${COLUMNS}, tracks, (owner_id = $2 AND name_key = $3) AS own FROM bot_music_playlists
       WHERE guild_id = $1 AND ((owner_id = $2 AND name_key = $3) OR code = $4)
       ORDER BY own DESC LIMIT 1`,
      [guildId, ownerId, name.toLowerCase(), code],
    );
    const row = result.rows[0];
    return row ? { ...toPlaylist(row), tracks: validTracks(row.tracks) } : null;
  }

  public async remove(guildId: string, ownerId: string, name: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_music_playlists WHERE guild_id = $1 AND owner_id = $2 AND name_key = $3", [guildId, ownerId, name.toLowerCase()]);
    return (result.rowCount ?? 0) > 0;
  }
}

export { MusicPlaylistRepository, type MusicPlaylistStorage, type PlaylistRules, type SaveResult, type SavedPlaylist };
