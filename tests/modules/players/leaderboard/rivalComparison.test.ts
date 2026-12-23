import { describe, expect, it } from "vitest";

import { compareRivals, findRival, type RivalBoard } from "../../../../src/modules/players/leaderboard/rivalComparison.js";

const entry = (name: string, score: bigint) => ({ name, score, shown: String(score) });
const boards: RivalBoard[] = [
  { label: "Solaris", entries: [entry("Chani", 50n), entry("Stilgar", 900n), entry("Stil Suit", 1n)] },
  { label: "Playtime", entries: [entry("Chani", 10n)] },
];

describe("rival comparison (#177)", () => {
  it("shows both ranks and who leads", () => {
    expect(compareRivals(boards, "chani", "Stilgar")).toBe("**Solaris** · they lead\nYou: 50 (#2)\nStilgar: 900 (#1)\n\n**Playtime** · you lead\nYou: 10 (#1)\nStilgar: not ranked");
  });

  it("asks which player when a part of a name fits several", () => {
    expect(findRival(boards, "stil")).toEqual({ matches: ["Stilgar", "Stil Suit"] });
    expect(findRival(boards, "STILGAR")).toEqual({ name: "Stilgar" });
    expect(findRival(boards, "gar")).toEqual({ name: "Stilgar" });
    expect(findRival(boards, "  ")).toEqual({ matches: [] });
  });
});
