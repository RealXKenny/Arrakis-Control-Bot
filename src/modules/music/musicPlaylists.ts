import { randomInt } from "node:crypto";
import { escapeMarkdown } from "discord.js";

import type { PlaylistRules, SavedPlaylist } from "../../infrastructure/database/music/MusicPlaylistRepository.js";

/**
 * Saved playlists (#75): a member saves the current queue under a name and plays it again later, or shares it with a
 * short code that anyone in the server can play. These are the rules shared by the command and the storage.
 */

/** Playlists one member may keep in one server. */
const MAX_PLAYLISTS = 10;
const MAX_NAME_LENGTH = 40;
/** Share codes avoid letters and digits that look alike (0/O, 1/I/L). */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 6;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/**
 * A playlist name as typed, trimmed and with runs of spaces folded, or null when it is empty, too long or has
 * characters that would break a reply (line breaks, Discord mentions). Names compare without regard to case.
 */
function normalizePlaylistName(input: string): string | null {
  const name = input.replace(/\s+/g, " ").trim();
  if (!name || name.length > MAX_NAME_LENGTH || /[@#<>`]/.test(name)) return null;
  return name;
}

/** A random share code such as `K7QM2P`; 31^6 (about 890 million) codes, so a clash is rare and simply retried. */
function newShareCode(random: (max: number) => number = randomInt): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index++) code += CODE_ALPHABET[random(CODE_ALPHABET.length)];
  return code;
}

/** The typed value as a share code (case ignored), or null when it can't be one. */
function parseShareCode(input: string): string | null {
  const code = input.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/** The member's playlists as reply lines, with each share code. */
function describePlaylists(playlists: readonly SavedPlaylist[]): string {
  if (!playlists.length) return "You have no saved playlists yet. Queue some songs, then use `/music playlist save`.";
  const lines = playlists.map((playlist) => `- **${escapeMarkdown(playlist.name)}** · ${playlist.trackCount} song${playlist.trackCount === 1 ? "" : "s"} · code \`${playlist.code}\``);
  return [`**Your playlists (${playlists.length} of ${MAX_PLAYLISTS})**`, ...lines, "-# Share a code and anyone can play it with `/music playlist play`."].join("\n");
}

/** The limits the playlist storage enforces. */
const PLAYLIST_RULES: PlaylistRules = Object.freeze({ maxPerMember: MAX_PLAYLISTS, newCode: () => newShareCode() });

export { MAX_NAME_LENGTH, PLAYLIST_RULES, MAX_PLAYLISTS, describePlaylists, newShareCode, normalizePlaylistName, parseShareCode, type SavedPlaylist };
