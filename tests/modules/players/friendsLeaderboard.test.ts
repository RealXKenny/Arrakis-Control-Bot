import { describe, expect, it } from "vitest";

import { friendsBoard } from "../../../src/modules/players/leaderboard/friendsLeaderboard.js";

const entry = (id: string, name: string, balance: string) => ({ id, name, balance, bank: balance, coins: "0", stored: "0" });
const entries = [entry("1", "Chani", "300"), entry("2", "Stilgar", "200"), entry("3", "Jessica", "100")];

describe("friends leaderboard (#226)", () => {
  it("keeps only followed players, matched by id or by name", () => {
    const board = friendsBoard(entries, [
      { playerKey: "id:3", playerName: "Old name" },
      { playerKey: "name:account|Stilgar", playerName: "stilgar" },
    ]);
    expect(board).toContain("Stilgar");
    expect(board).toContain("Jessica");
    expect(board).not.toContain("Chani");
    expect(board.indexOf("Stilgar")).toBeLessThan(board.indexOf("Jessica"));
  });

  it("says so when no followed player has a balance", () => {
    expect(friendsBoard(entries, [{ playerKey: "id:9", playerName: "Nobody" }])).toContain("None of the players");
  });
});
