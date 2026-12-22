import { escapeMarkdown } from "discord.js";

interface RivalEntry {
  name: string;
  /** Bigger is better. */
  score: bigint;
  /** How the score reads, such as "12h" or "40 kills". */
  shown: string;
}

interface RivalBoard {
  label: string;
  entries: readonly RivalEntry[];
}

const fold = (value: string): string => value.trim().toLocaleLowerCase("en-US");

/** The one character `query` means: the exact name, else the only name containing it. */
function findRival(boards: readonly RivalBoard[], query: string): { name: string } | { matches: string[] } {
  const wanted = fold(query);
  const names = [...new Map(boards.flatMap((board) => board.entries).map((entry) => [fold(entry.name), entry.name]))];
  const exact = names.find(([key]) => key === wanted);
  if (exact) return { name: exact[1] };
  const partial = names.filter(([key]) => wanted && key.includes(wanted)).map(([, name]) => name);
  return partial.length === 1 ? { name: partial[0]! } : { matches: partial.slice(0, 10) };
}

/** Your score and theirs on each board, with each rank and who is ahead (#177). */
function compareRivals(boards: readonly RivalBoard[], me: string, rival: string): string {
  return boards
    .map((board) => {
      const ranked = [...board.entries].sort((a, b) => (a.score === b.score ? 0 : a.score > b.score ? -1 : 1));
      const find = (name: string) => ranked.findIndex((entry) => fold(entry.name) === fold(name));
      const mine = find(me);
      const theirs = find(rival);
      const side = (index: number): string => (index < 0 ? "not ranked" : `${ranked[index]!.shown} (#${index + 1})`);
      const myScore = ranked[mine]?.score ?? 0n;
      const theirScore = ranked[theirs]?.score ?? 0n;
      const verdict = mine < 0 && theirs < 0 ? "" : myScore === theirScore ? " · level" : myScore > theirScore ? " · you lead" : " · they lead";
      return `**${board.label}**${verdict}\nYou: ${side(mine)}\n${escapeMarkdown(rival)}: ${side(theirs)}`;
    })
    .join("\n\n");
}

export { compareRivals, findRival };
export type { RivalBoard, RivalEntry };
