/** Most messages one member can send into the game from one channel within the window. */
const FLOOD_LIMIT = 5;
const FLOOD_WINDOW_MS = 10_000;
/** Most member and channel pairs remembered at once. */
const MAX_TRACKED = 2_000;

export type RelayVerdict = { allowed: true } | { allowed: false; notice: string | null };

export const FLOOD_NOTICE = "You're sending messages faster than game chat can take them, so this one stayed in Discord. Wait a few seconds and send it again.";
export const BLOCKED_WORD_NOTICE = "That message stayed in Discord: it contains a word this server keeps out of game chat.";

/**
 * Discord's keyword syntax (the `AUTOMOD_BLOCKED_WORDS` list): a bare word matches a whole word, and `*` at either end
 * lets it run on into the surrounding letters.
 */
function keywordPattern(keyword: string): RegExp | null {
  const core = keyword.replace(/^\*+|\*+$/g, "");
  if (!core) return null;
  const body = core.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const before = keyword.startsWith("*") ? "" : "(?<![\\p{L}\\p{N}])";
  const after = keyword.endsWith("*") ? "" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`${before}${body}${after}`, "iu");
}

/** What the Discord-to-game relay refuses: blocked words and one member flooding the channel. */
export class GameRelayGuard {
  private readonly recent = new Map<string, { times: number[]; warned: boolean }>();

  public constructor(private readonly blockedWords: () => readonly string[] = () => []) {}

  public check(key: string, text: string, now = Date.now()): RelayVerdict {
    if (this.blockedWords().some((word) => keywordPattern(word)?.test(text))) return { allowed: false, notice: BLOCKED_WORD_NOTICE };
    const entry = this.recent.get(key) ?? { times: [], warned: false };
    entry.times = entry.times.filter((time) => now - time < FLOOD_WINDOW_MS);
    // Re-inserted so the first entry is always the one quiet the longest.
    this.recent.delete(key);
    this.recent.set(key, entry);
    if (this.recent.size > MAX_TRACKED) this.recent.delete(this.recent.keys().next().value!);
    if (entry.times.length >= FLOOD_LIMIT) {
      const notice = entry.warned ? null : FLOOD_NOTICE;
      entry.warned = true;
      return { allowed: false, notice };
    }
    entry.times.push(now);
    entry.warned = false;
    return { allowed: true };
  }
}
