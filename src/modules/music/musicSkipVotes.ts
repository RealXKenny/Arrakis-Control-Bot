/**
 * Vote skip (#76). Members in the music voice channel who are neither the song's requester nor a DJ can vote to skip;
 * the song skips once at least half of the listeners agree. Votes belong to one song (they reset when it changes) and
 * are counted again against the current listeners on every vote, so a voter who left no longer counts.
 */

/** A member in the music voice channel, as vote skip sees them. */
interface VoiceListener {
  id: string;
  bot: boolean;
  /** Self- or server-deafened members can't hear the song, so they don't count as listeners. */
  deaf: boolean;
}

interface SkipTally {
  /** Votes from members still listening. */
  votes: number;
  /** Votes needed: half of the listeners, rounded up, at least one. */
  needed: number;
  listeners: number;
  passes: boolean;
}

/** The members who count: people (not bots) in the channel who can hear it. */
function countedListeners(members: Iterable<VoiceListener>): string[] {
  const ids: string[] = [];
  for (const member of members) if (!member.bot && !member.deaf) ids.push(member.id);
  return ids;
}

/** Counts the votes of the current listeners. */
function tallySkipVotes(voters: ReadonlySet<string>, listeners: readonly string[]): SkipTally {
  const votes = listeners.filter((id) => voters.has(id)).length;
  const needed = Math.max(1, Math.ceil(listeners.length / 2));
  return { votes, needed, listeners: listeners.length, passes: votes >= needed };
}

/** The votes for one song. A new song starts a new ballot. */
class SkipBallot {
  private songId: string | undefined;
  private readonly voters = new Set<string>();

  /** Adds a vote for `songId` and tallies it; a vote for a different song than the last one clears the old votes. */
  public vote(songId: string, voterId: string, listeners: readonly string[]): SkipTally & { alreadyVoted: boolean } {
    if (this.songId !== songId) { this.songId = songId; this.voters.clear(); }
    const alreadyVoted = this.voters.has(voterId);
    this.voters.add(voterId);
    return { ...tallySkipVotes(this.voters, listeners), alreadyVoted };
  }

  public reset(): void {
    this.songId = undefined;
    this.voters.clear();
  }
}

export { SkipBallot, countedListeners, tallySkipVotes, type SkipTally, type VoiceListener };
