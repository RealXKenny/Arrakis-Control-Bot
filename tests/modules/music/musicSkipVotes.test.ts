import { describe, expect, it } from "vitest";

import { SkipBallot, countedListeners, tallySkipVotes } from "../../../src/modules/music/musicSkipVotes.js";

describe("music vote skip (#76)", () => {
  it("needs half of the listeners, rounded up, and at least one vote", () => {
    expect(tallySkipVotes(new Set(["a"]), ["a"])).toEqual({ votes: 1, needed: 1, listeners: 1, passes: true });
    expect(tallySkipVotes(new Set(["a"]), ["a", "b", "c"])).toMatchObject({ needed: 2, passes: false });
    expect(tallySkipVotes(new Set(["a", "b"]), ["a", "b", "c", "d"])).toMatchObject({ needed: 2, passes: true });
    expect(tallySkipVotes(new Set(["gone"]), ["a", "b"])).toMatchObject({ votes: 0, passes: false });
  });

  it("leaves out bots and deafened members", () => {
    expect(countedListeners([{ id: "a", bot: false, deaf: false }, { id: "bot", bot: true, deaf: false }, { id: "d", bot: false, deaf: true }])).toEqual(["a"]);
  });

  it("keeps one ballot per song", () => {
    const ballot = new SkipBallot();
    expect(ballot.vote("song-1", "a", ["a", "b", "c"])).toMatchObject({ votes: 1, alreadyVoted: false });
    expect(ballot.vote("song-1", "a", ["a", "b", "c"])).toMatchObject({ votes: 1, alreadyVoted: true });
    expect(ballot.vote("song-2", "b", ["a", "b", "c"])).toMatchObject({ votes: 1, alreadyVoted: false });
  });
});
