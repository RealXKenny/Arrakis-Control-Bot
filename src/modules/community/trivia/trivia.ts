/** Questions from Frank Herbert's Dune. The first answer is the right one; the order is shuffled when asked. */
const QUESTIONS: readonly { question: string; answers: readonly [string, string, string, string] }[] = [
  { question: "What is the desert planet the spice comes from?", answers: ["Arrakis", "Caladan", "Giedi Prime", "Salusa Secundus"] },
  { question: "What is another name for the spice?", answers: ["Melange", "Sapho", "Semuta", "Rachag"] },
  { question: "Who are the desert people of Arrakis?", answers: ["Fremen", "Sardaukar", "Tleilaxu", "Ixians"] },
  { question: "What do the Fremen call the sandworm?", answers: ["Shai-Hulud", "Muad'Dib", "Lisan al-Gaib", "Sietch"] },
  { question: "What does a stillsuit do?", answers: ["Reclaims the body's water", "Stops blades", "Lets the wearer fly", "Hides from radar"] },
  { question: "Which house does Paul belong to?", answers: ["Atreides", "Harkonnen", "Corrino", "Ordos"] },
  { question: "What is Paul's home world?", answers: ["Caladan", "Arrakis", "Kaitain", "Giedi Prime"] },
  { question: "Who is Paul's mother?", answers: ["Lady Jessica", "Chani", "Princess Irulan", "Alia"] },
  { question: "What are the Emperor's elite soldiers called?", answers: ["Sardaukar", "Fedaykin", "Mentats", "Face Dancers"] },
  { question: "Which group trains in the Voice?", answers: ["Bene Gesserit", "Spacing Guild", "Mentats", "CHOAM"] },
  { question: "Who controls travel between the stars?", answers: ["The Spacing Guild", "CHOAM", "The Landsraad", "The Bene Tleilax"] },
  { question: "What is an ornithopter?", answers: ["An aircraft with beating wings", "A sand vehicle", "A water trap", "A spice factory"] },
];

export const TRIVIA_PREFIX = "trivia:";

export interface TriviaQuestion {
  index: number;
  question: string;
  choices: { label: string; id: string }[];
}

/** A random question with its answers shuffled. Each button id names the question and which answer it is. */
export function triviaQuestion(random: () => number = Math.random): TriviaQuestion {
  const index = Math.floor(random() * QUESTIONS.length);
  const entry = QUESTIONS[index]!;
  const choices = entry.answers.map((label, answer) => ({ label, id: `${TRIVIA_PREFIX}${index}:${answer}` }));
  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [choices[i], choices[j]] = [choices[j]!, choices[i]!];
  }
  return { index, question: entry.question, choices };
}

/** The reply to a pressed answer, or null for an id that names no question. */
export function triviaResult(customId: string): string | null {
  const [index, answer] = customId.slice(TRIVIA_PREFIX.length).split(":").map(Number);
  const entry = QUESTIONS[index!];
  if (!entry || entry.answers[answer!] === undefined) return null;
  return answer === 0 ? `✅ Right: **${entry.answers[0]}**.` : `❌ Not quite. The answer is **${entry.answers[0]}**.`;
}
