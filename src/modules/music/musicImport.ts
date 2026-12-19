import { escapeMarkdown } from "discord.js";
import { LoadType, type LavalinkResponse, type Track } from "shoukaku";

import { MusicUserError } from "./musicTracks.js";

/**
 * Playlist import (#111, April 2027 roadmap): `/music playlist import link:` loads a whole playlist or album into the
 * queue in one go. This file holds the parts that need no Discord or Lavalink connection.
 *
 * Lavalink (with LavaSrc for Spotify and Apple Music) loads the playlist. Spotify and Apple Music are "mirror"
 * sources: their tracks carry only metadata, and LavaSrc looks for a playable copy with the providers in Lavalink's
 * `application.yml` when each song starts. A song with no copy would only fail when its turn comes, so the import
 * runs the same search first (`scsearch:<title> <artist>`, the provider of the committed Lavalink template) and lists
 * the songs it can't find instead of queueing them. Direct sources (SoundCloud, Bandcamp, YouTube, Deezer with its own
 * credentials) only return songs they can play, so their songs are not searched.
 */

/** At most this many songs are taken from one playlist; the rest are reported, never queued. */
const IMPORT_LIMIT = 200;
/** Searches running at once while checking mirrored songs, so a 200-song import doesn't flood Lavalink. */
const CHECK_CONCURRENCY = 4;
/** After this long, songs not checked yet are queued unchecked (LavaSrc still searches when they play). */
const CHECK_DEADLINE_MS = 90_000;
/** Matches the provider in `guides/lavalink/application.yml.example`. */
const MIRROR_SEARCH_PREFIX = "scsearch";
const MIRROR_SOURCES: ReadonlySet<string> = new Set(["spotify", "applemusic"]);
/** Songs named in the reply before "and N more", so the reply stays well under Discord's 2,000 characters. */
const LISTED_MISSING = 12;

const PLAYLIST_HOSTS = ["open.spotify.com", "music.apple.com", "deezer.com", "deezer.page.link", "soundcloud.com", "bandcamp.com", "youtube.com", "youtu.be"] as const;

/**
 * Checks that a link is a supported HTTPS playlist or album link and returns it normalised. Single songs are refused
 * with a pointer to `/music play`, so a mistaken import doesn't look like a 1-song playlist.
 * @throws MusicUserError for anything else.
 */
function playlistLink(value: string): string {
  const text = value.trim();
  let url: URL;
  try { url = new URL(text); } catch { throw new MusicUserError("Paste a playlist or album link from Spotify, Apple Music, Deezer, YouTube, SoundCloud or Bandcamp."); }
  const host = PLAYLIST_HOSTS.find((entry) => url.hostname === entry || url.hostname.endsWith(`.${entry}`));
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || !host) {
    throw new MusicUserError("Paste a playlist or album link from Spotify, Apple Music, Deezer, YouTube, SoundCloud or Bandcamp.");
  }
  const path = url.pathname;
  const isList = host === "youtube.com" || host === "youtu.be" ? url.searchParams.has("list")
    : host === "soundcloud.com" ? /\/sets\//.test(path)
      : host === "bandcamp.com" ? /^\/album\//.test(path)
        : host === "deezer.page.link" ? true
          : /\/(playlist|album)\//.test(path);
  if (!isList) throw new MusicUserError("That link is a single song, not a playlist or album. Use `/music play` for single songs.");
  return url.toString();
}

interface LoadedPlaylist {
  name: string;
  /** The first `IMPORT_LIMIT` songs, in playlist order. */
  tracks: Track[];
  /** Songs past the import limit. */
  overLimit: number;
  /** Songs the playlist lists but Lavalink didn't return (only known when LavaSrc reports the total). */
  unloaded: number;
}

/**
 * Reads Lavalink's answer for a playlist link.
 * @throws MusicUserError when nothing loaded, the source failed, or the link was not a playlist after all.
 */
function loadedPlaylist(result: LavalinkResponse | undefined): LoadedPlaylist {
  if (!result || result.loadType === LoadType.EMPTY) throw new MusicUserError("That playlist is empty, private or could not be found.");
  if (result.loadType === LoadType.ERROR) throw new MusicUserError("Lavalink couldn't load that playlist. Check that the source is enabled on your server.");
  if (result.loadType !== LoadType.PLAYLIST) throw new MusicUserError("That link is a single song, not a playlist or album. Use `/music play` for single songs.");
  const all = result.data.tracks;
  if (!all.length) throw new MusicUserError("That playlist is empty, private or could not be found.");
  // LavaSrc playlists report the playlist's own size; Lavaplayer sources don't, and then nothing is counted as unloaded.
  const total = (result.data.pluginInfo as { totalTracks?: unknown } | undefined)?.totalTracks;
  const unloaded = typeof total === "number" && Number.isInteger(total) && total > all.length ? Math.min(total, IMPORT_LIMIT) - Math.min(all.length, IMPORT_LIMIT) : 0;
  return {
    name: result.data.info.name?.trim() || "Playlist",
    tracks: all.slice(0, IMPORT_LIMIT),
    overLimit: Math.max(0, (typeof total === "number" && total > all.length ? total : all.length) - IMPORT_LIMIT),
    unloaded: Math.max(0, unloaded),
  };
}

/** Whether LavaSrc must find a playable copy of this song when it starts. */
function needsMirror(track: Track): boolean {
  return MIRROR_SOURCES.has(track.info.sourceName);
}

/** The search LavaSrc runs for a mirrored song with the template's provider (`%QUERY%` is the title then the artist). */
function mirrorQuery(track: Track): string {
  const author = track.info.author?.trim();
  return `${MIRROR_SEARCH_PREFIX}:${track.info.title.trim()}${author && author.toLowerCase() !== "unknown" ? ` ${author}` : ""}`;
}

interface CheckedTracks {
  /** Songs to queue, in playlist order. */
  playable: Track[];
  /** Mirrored songs the search found nothing for. */
  missing: Track[];
  /** Mirrored songs not checked because the deadline passed or the search failed; they are queued. */
  unchecked: number;
}

/**
 * Searches for a playable copy of every mirrored song (bounded concurrency and deadline). Only an empty answer counts
 * as missing: a failed or refused search (for example a provider that is switched off) keeps the song, since the
 * import can't tell, and LavaSrc will try again when it plays.
 * @param search Runs one Lavalink search; may throw.
 * @param now Clock, for tests.
 */
async function checkMirroredTracks(
  tracks: readonly Track[],
  search: (query: string) => Promise<LavalinkResponse | undefined>,
  { concurrency = CHECK_CONCURRENCY, deadlineMs = CHECK_DEADLINE_MS, now = Date.now }: { concurrency?: number; deadlineMs?: number; now?: () => number } = {},
): Promise<CheckedTracks> {
  const verdict: ("found" | "missing" | "unchecked")[] = tracks.map((track) => (needsMirror(track) ? "unchecked" : "found"));
  const pending = tracks.map((_, index) => index).filter((index) => verdict[index] === "unchecked");
  const deadline = now() + deadlineMs;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < pending.length && now() < deadline) {
      const index = pending[next++]!;
      try {
        const result = await search(mirrorQuery(tracks[index]!));
        if (!result || result.loadType === LoadType.EMPTY || (result.loadType === LoadType.SEARCH && !result.data.length)) verdict[index] = "missing";
        else if (result.loadType !== LoadType.ERROR) verdict[index] = "found";
      } catch {
        // Unknown: the song stays queued and is counted as unchecked.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
  return {
    playable: tracks.filter((_, index) => verdict[index] !== "missing"),
    missing: tracks.filter((_, index) => verdict[index] === "missing"),
    unchecked: verdict.filter((value) => value === "unchecked").length,
  };
}

interface ImportOutcome {
  name: string;
  added: number;
  /** Songs that were found but didn't fit the queue. */
  noRoom: number;
  missing: readonly Track[];
  unchecked: number;
  overLimit: number;
  unloaded: number;
}

/** The member's reply. Every line is a whole catalog phrase (or a song name), so it translates line by line. */
function describeImport(outcome: ImportOutcome): string {
  const lines = [outcome.added === 1
    ? `Imported **${escapeMarkdown(outcome.name.slice(0, 100))}**: added 1 song to the queue.`
    : `Imported **${escapeMarkdown(outcome.name.slice(0, 100))}**: added ${outcome.added} songs to the queue.`];
  if (outcome.noRoom) lines.push(`The queue is full: ${outcome.noRoom} more songs were not added.`);
  if (outcome.overLimit) lines.push(`Only the first ${IMPORT_LIMIT} songs are imported; ${outcome.overLimit} were left out.`);
  if (outcome.unloaded) lines.push(`${outcome.unloaded} songs in the playlist could not be loaded (removed or not available here).`);
  if (outcome.missing.length) {
    lines.push(`Not found (${outcome.missing.length}):`);
    for (const track of outcome.missing.slice(0, LISTED_MISSING)) {
      const author = track.info.author?.trim();
      lines.push(`- ${escapeMarkdown(track.info.title.slice(0, 80))}${author ? ` · ${escapeMarkdown(author.slice(0, 40))}` : ""}`);
    }
    if (outcome.missing.length > LISTED_MISSING) lines.push(`…and ${outcome.missing.length - LISTED_MISSING} more.`);
  }
  if (outcome.unchecked) lines.push(`-# ${outcome.unchecked} songs could not be checked in time; they were added and are skipped if no copy is found when they play.`);
  return lines.join("\n");
}

export { CHECK_CONCURRENCY, CHECK_DEADLINE_MS, IMPORT_LIMIT, LISTED_MISSING, checkMirroredTracks, describeImport, loadedPlaylist, mirrorQuery, needsMirror, playlistLink };
export type { CheckedTracks, ImportOutcome, LoadedPlaylist };
