import { formatLeaderboardPage, type SolariEntry } from "./solariLeaderboard.js";

/** How many followed players fit on one card. */
const FRIENDS_SHOWN = 15;

interface Follow {
  playerKey: string;
  playerName: string;
}

const fold = (value: string): string => value.trim().toLocaleLowerCase("en-US");

/**
 * The Solari leaderboard narrowed to the players a member follows (#226). The order is the server ranking's, so a
 * filtered list stays sorted. A follow matches by player id, or by name when the follow has none.
 */
function friendsBoard(entries: readonly SolariEntry[], follows: readonly Follow[]): string {
  const keys = new Set(follows.map((follow) => follow.playerKey));
  const names = new Set(follows.filter((follow) => !follow.playerKey.startsWith("id:")).map((follow) => fold(follow.playerName)));
  const mine = entries.filter((entry) => keys.has(`id:${entry.id}`) || names.has(fold(entry.name)));
  if (!mine.length) return "None of the players you follow has a readable Solari balance yet.";
  return formatLeaderboardPage(mine, 1, FRIENDS_SHOWN);
}

export { FRIENDS_SHOWN, friendsBoard };
