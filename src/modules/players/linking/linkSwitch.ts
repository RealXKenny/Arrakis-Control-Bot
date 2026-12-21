import type { PlayerLinkEvent, PlayerLinkHistoryEntry, PlayerLinkHistoryStorage } from "../../../infrastructure/database/members/PlayerLinkHistoryRepository.js";

/**
 * Switching a linked character (#65).
 *
 * The Console links one Discord account to one character, and a verification code proves the member controls the
 * character it was sent to. A switch therefore works like a link: the member names the new character, the Console
 * sends a code to it in game, and the member enters the code. The old link stays in place until the code is accepted,
 * so a mistyped name or a code that never arrives leaves the member linked as before. Accepting the code moves the
 * link in one step; the Discord roles are never removed (the linked role is kept, only the nickname follows the new
 * character) and the player bank belongs to the dashboard, keyed by the Discord account, so it moves with the link.
 *
 * If the Console refuses to send a code while an account is linked, the member can press "Unlink and Send Code": the
 * old link is removed and the code requested in the same press. That is the one path where a member can end up with no
 * link (the code is not entered); the card says so before they press it.
 *
 * Pending switches live in memory only. A restart forgets them, and the history then falls back to the last linked
 * character it recorded; nothing else depends on them.
 */

/** How long a started switch is remembered: longer than any Console code lifetime, which is five minutes by default. */
const PENDING_SWITCH_MS = 15 * 60 * 1000;
/** A bound on remembered switches, so a flood of modal submissions cannot grow the map without limit. */
const MAX_PENDING_SWITCHES = 500;
/** History entries shown to staff in `/userinfo`. */
const HISTORY_SHOWN = 5;

interface PendingSwitch {
  /** The character linked when the switch started, as the Console reported it; null when it could not be read. */
  oldName: string | null;
  /** The character the member asked to switch to (used by "Unlink and Send Code"). */
  newName: string;
  startedAt: number;
}

class PendingSwitches {
  private readonly entries = new Map<string, PendingSwitch>();

  public constructor(private readonly now: () => number = Date.now) {}

  public start(userId: string, oldName: string | null, newName: string): void {
    this.prune();
    this.entries.delete(userId);
    if (this.entries.size >= MAX_PENDING_SWITCHES) {
      // Map iteration is insertion order, so the first key is the oldest switch.
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(userId, { oldName, newName, startedAt: this.now() });
  }

  /** The member's switch, if it was started recently. Does not remove it. */
  public peek(userId: string): PendingSwitch | null {
    const entry = this.entries.get(userId);
    if (!entry) return null;
    if (this.now() - entry.startedAt > PENDING_SWITCH_MS) {
      this.entries.delete(userId);
      return null;
    }
    return entry;
  }

  /** The member's switch, removed so a second verification does not record it again. */
  public take(userId: string): PendingSwitch | null {
    const entry = this.peek(userId);
    this.entries.delete(userId);
    return entry;
  }

  private prune(): void {
    const cutoff = this.now() - PENDING_SWITCH_MS;
    for (const [userId, entry] of this.entries) if (entry.startedAt < cutoff) this.entries.delete(userId);
  }
}

/** Shared by the switch, verify and unlink handlers, which are separate Sapphire pieces. */
const pendingSwitches = new PendingSwitches();

const sameName = (left: string | null, right: string | null) => Boolean(left && right && left.trim().toLowerCase() === right.trim().toLowerCase());

/** The character the history last saw linked, or null when the newest entry is an unlink or there is none. */
async function lastLinkedName(history: PlayerLinkHistoryStorage, userId: string): Promise<string | null> {
  const [latest] = await history.recent(userId, 1);
  return latest && latest.event !== "unlinked" ? latest.characterName : null;
}

/**
 * Records an accepted verification code. It is a switch when the member was linked to a different character before:
 * known from the switch they started, else from the last link the history recorded.
 */
async function recordVerifiedLink(
  history: PlayerLinkHistoryStorage,
  userId: string,
  characterName: string | null,
  pending: PendingSwitch | null,
): Promise<{ event: PlayerLinkEvent; previousName: string | null }> {
  const previous = pending?.oldName ?? (await lastLinkedName(history, userId));
  const event: PlayerLinkEvent = previous && characterName && !sameName(previous, characterName) ? "switched" : "linked";
  const previousName = event === "switched" ? previous : null;
  await history.add(userId, { event, characterName, previousName });
  return { event, previousName };
}

/** Records an unlink, naming the character the bot last saw linked (the unlink route does not return it). */
async function recordUnlink(history: PlayerLinkHistoryStorage, userId: string, knownName: string | null = null): Promise<void> {
  const characterName = knownName ?? (await lastLinkedName(history, userId));
  await history.add(userId, { event: "unlinked", characterName, previousName: null });
}

const escapeName = (name: string) => name.replace(/[\\*_`~|>#[\]()<@]/g, (character) => `\\${character}`);
const stamp = (date: Date) => `<t:${Math.floor(date.getTime() / 1000)}:f>`;

/** Plain markdown lines for the staff `/userinfo` card, newest first. Names are escaped so they cannot format or mention. */
function linkHistoryLines(entries: readonly PlayerLinkHistoryEntry[]): string[] {
  if (entries.length === 0) return ["No link changes recorded through the bot."];
  return entries.slice(0, HISTORY_SHOWN).map((entry) => {
    const name = entry.characterName ? escapeName(entry.characterName) : "unknown character";
    if (entry.event === "switched") return `${stamp(entry.at)} Switched from ${entry.previousName ? escapeName(entry.previousName) : "unknown character"} to ${name}`;
    if (entry.event === "unlinked") return `${stamp(entry.at)} Unlinked ${name}`;
    return `${stamp(entry.at)} Linked ${name}`;
  });
}

export { HISTORY_SHOWN, PENDING_SWITCH_MS, PendingSwitches, linkHistoryLines, pendingSwitches, recordUnlink, recordVerifiedLink, type PendingSwitch };
