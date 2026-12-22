const WORD = /[\p{L}\p{N}]{3,}/gu;
const FILLER = new Set(["the", "and", "for", "with", "not", "can", "cant", "have", "has", "was", "are", "but", "you", "your", "this", "that", "from", "when", "ticket", "help", "please"]);

const words = (text: string): Set<string> => new Set((text.toLowerCase().match(WORD) ?? []).filter((word) => !FILLER.has(word)));

/**
 * Earlier tickets that share the most words with this one (#131). Subject words count double, and a ticket needs at
 * least two points so one common word does not make a match.
 */
export function similarTickets<T extends { id: number; subject: string; description: string }>(
  current: { id: number; subject: string; description: string },
  earlier: readonly T[],
  limit = 5,
): T[] {
  const subject = words(current.subject);
  const all = words(`${current.subject} ${current.description}`);
  return earlier
    .filter((ticket) => ticket.id !== current.id)
    .map((ticket) => {
      const theirs = words(`${ticket.subject} ${ticket.description}`);
      let score = 0;
      for (const word of all) if (theirs.has(word)) score += subject.has(word) ? 2 : 1;
      return { ticket, score };
    })
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score || b.ticket.id - a.ticket.id)
    .slice(0, limit)
    .map(({ ticket }) => ticket);
}
