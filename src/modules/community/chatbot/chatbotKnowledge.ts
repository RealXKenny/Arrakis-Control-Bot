import type { ContainerBuilder } from "discord.js";
import { TfIdfIndex, normalizeText, tokenize } from "../suggestions/textAnalysis.js";

/**
 * Everything the chatbot can answer from memory: the server FAQ, the command catalog, built-in
 * Dune: Awakening game knowledge and the answers staff teach it. Questions are matched with the same local TF-IDF search the
 * suggestion assistant uses, so it runs in memory with no model and no network.
 */

/** `rule` and `setting` are this server's own rules and live settings (#83, `serverKnowledge.ts`). */
type KnowledgeSource = "faq" | "command" | "taught" | "learned" | "game" | "wiki" | "rule" | "setting";

interface KnowledgeEntry {
  id: string;
  source: KnowledgeSource;
  /** Short heading, such as an FAQ question or a command name. */
  title: string;
  answer: string;
  /** Longer text only the AI model reads; rule-based replies use `answer`. */
  detail?: string;
  /** Extra words that help matching but are not shown. */
  keywords?: string;
  /** Link to where the answer came from, such as the chat message it was learned from. */
  link?: string;
  /** Multiplies the match score; defaults to the source's weight. */
  weight?: number;
}

interface KnowledgeMatch {
  entry: KnowledgeEntry;
  score: number;
}

interface HelpCommand {
  name: string;
  description?: string;
  access?: string;
}

/** A confident answer. Below it, matches are only offered as "did you mean". */
const ANSWER_SCORE = 0.3;
const SUGGEST_SCORE = 0.14;
/**
 * Taught answers are what staff explicitly want said, so they win close calls; FAQ answers
 * beat a command whose name merely shares a word ("get started" is not `/server start`).
 */
/**
 * Wiki snapshot pages are many, so they rank below the hand-written game facts and the server's own answers. The
 * server's rules and live settings (#83) rank above game facts, so a question about this server is answered from this
 * server first; taught answers still win, because staff wrote them on purpose.
 */
const SOURCE_WEIGHT: Readonly<Record<KnowledgeSource, number>> = Object.freeze({ taught: 1.25, rule: 1.2, faq: 1.15, setting: 1.15, game: 1.1, wiki: 0.8, learned: 0.95, command: 0.8 });
const MAX_WEIGHT = 1.25;

class ChatKnowledge {
  private readonly index = new TfIdfIndex();
  private readonly entries = new Map<string, KnowledgeEntry>();
  private readonly exact = new Map<string, string>();

  public constructor(entries: readonly KnowledgeEntry[] = []) {
    for (const entry of entries) this.add(entry);
  }

  public get size(): number {
    return this.entries.size;
  }

  public add(entry: KnowledgeEntry): void {
    this.entries.set(entry.id, entry);
    // The title counts twice: it is what members are most likely to ask in their own words.
    const tokens = tokenize(joinNumbered(`${entry.title} ${entry.title} ${entry.keywords ?? ""} ${entry.source === "taught" ? entry.title : entry.answer}`));
    this.index.set(entry.id, tokens);
    // Asking exactly an FAQ heading, a rule title or a taught question always gets that answer.
    if ((entry.source === "faq" || entry.source === "rule" || entry.source === "taught") && (entry.source === "taught" || !this.exact.has(exactKey(entry.title)))) this.exact.set(exactKey(entry.title), entry.id);
  }

  public remove(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    this.index.remove(id);
    if (this.exact.get(exactKey(entry.title)) === id) this.exact.delete(exactKey(entry.title));
  }

  public get(id: string): KnowledgeEntry | undefined {
    return this.entries.get(id);
  }

  /** Best matches first. An exact FAQ heading or taught question always comes back on top with score 1. */
  public search(question: string, limit = 5): KnowledgeMatch[] {
    const exactId = this.exact.get(exactKey(question));
    const exactEntry = exactId ? this.entries.get(exactId) : undefined;
    const tokens = tokenize(joinNumbered(question));
    const results = tokens.length === 0 ? [] : this.index.similar(tokens, { limit: Math.max(limit * 4, 60), minScore: SUGGEST_SCORE / MAX_WEIGHT });
    const matches = results
      .map(({ id, score }) => ({ entry: this.entries.get(id)!, score }))
      .filter((match) => match.entry && match.entry.id !== exactId)
      .map((match) => ({ ...match, score: Math.min(1, match.score * (match.entry.weight ?? SOURCE_WEIGHT[match.entry.source]) * titleFit(match.entry, tokens)) }))
      .filter((match) => match.score >= SUGGEST_SCORE)
      .sort((left, right) => right.score - left.score || left.entry.id.localeCompare(right.entry.id));
    return [...(exactEntry ? [{ entry: exactEntry, score: 1 }] : []), ...matches].slice(0, limit);
  }
}

const NUMBER_WORDS: Readonly<Record<string, string>> = Object.freeze({ one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10" });

/**
 * The search drops bare numbers, which would make "Chapter 2" and "Chapter 3" the same question.
 * Numbered names are joined into one word first: "chapter 2" and "chapter two" both become
 * "chapter2", and "update 1.2" becomes "update1_2".
 */
function joinNumbered(value: string): string {
  return value.replace(/\b(chapter|update|patch|version|season|part|act|tier|mk|mark|hotfix)\s*#?\s*(\d+(?:\.\d+)*|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi, (_, name: string, number: string) => {
    const digits = NUMBER_WORDS[number.toLowerCase()] ?? number;
    return `${name.toLowerCase()}${digits.replace(/\./g, "x")}`;
  });
}

/**
 * Game pages are named after what they are, so the question should name the page. "What is a
 * scout ornithopter" fits "Scout Ornithopter" fully (a small boost) but "Scout Ornithopter Engine
 * Mk6" only in part (a cut for each title word the question doesn't have). Other sources keep
 * their plain score.
 */
function titleFit(entry: KnowledgeEntry, question: readonly string[]): number {
  if (entry.source !== "game" && entry.source !== "wiki") return 1;
  const title = [...new Set(tokenize(joinNumbered(entry.title)))];
  if (title.length === 0) return 1;
  const asked = new Set(question);
  const covered = title.filter((token) => asked.has(token)).length / title.length;
  // Hand-written game facts are few and broad, so they only lose a little for a partial fit and never gain.
  if (entry.source === "game") return covered === 1 ? 1 : 0.7 + 0.3 * covered;
  return covered === 1 ? 1.2 : 0.4 + 0.6 * covered;
}

function exactKey(value: string): string {
  return normalizeText(value).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** FAQ entries read straight from the FAQ panel, so the chatbot never drifts from it. */
function faqEntries(containers: readonly ContainerBuilder[]): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];
  containers.forEach((container, index) => {
    const texts = container.toJSON().components.flatMap((component) => ("content" in component && typeof component.content === "string" ? [component.content] : []));
    const heading = texts.find((text) => /^#{1,3} /.test(text));
    const body = texts.filter((text) => text !== heading && !text.startsWith("-# ")).join("\n\n").trim();
    if (!heading || !body) return;
    const title = index === 0 ? "About the server" : sentenceCase(heading.replace(/^#{1,3} /, "").replace(/[^\p{L}\p{N}?'’ :—-]+/gu, " ").replace(/\s+/g, " ").trim());
    entries.push({ id: `faq:${index}`, source: "faq", title, answer: body, keywords: index === 0 ? "about server what is this region playstyle pve rules start welcome" : /\bPVP\b/i.test(title) ? "pvp pve server playstyle" : undefined });
  });
  return entries;
}

function commandEntries(commands: readonly HelpCommand[]): KnowledgeEntry[] {
  const seen = new Set<string>();
  return commands.flatMap((command) => {
    if (seen.has(command.name)) return [];
    seen.add(command.name);
    const description = command.description?.trim();
    const access = command.access && command.access !== "Everyone" ? ` (${command.access.toLowerCase()} only)` : "";
    return [{
      id: `command:${command.name}`,
      source: "command" as const,
      title: `/${command.name}`,
      answer: `Use \`/${command.name}\`${access}${description ? `: ${lowerFirst(description)}` : "."}`,
      keywords: `${command.name.replaceAll("-", " ")} ${description ?? ""} command slash`,
    }];
  });
}

function taughtEntry(answer: { id: string; question: string; answer: string }): KnowledgeEntry {
  return { id: `taught:${answer.id}`, source: "taught", title: answer.question, answer: answer.answer };
}

/** An answer learned from chat. Staff answers are trusted a little more than members'. */
function learnedEntry(answer: { id: string; guildId: string; channelId: string; question: string; answer: string; answerMessageId: string; fromStaff: boolean }): KnowledgeEntry {
  return {
    id: `learned:${answer.id}`,
    source: "learned",
    title: answer.question,
    answer: answer.answer,
    link: `https://discord.com/channels/${answer.guildId}/${answer.channelId}/${answer.answerMessageId}`,
    weight: answer.fromStaff ? 1.05 : SOURCE_WEIGHT.learned,
  };
}

function sentenceCase(value: string): string {
  const lower = value.toLowerCase().replace(/\bpvp\b/g, "PvP").replace(/\bpve\b/g, "PvE").replace(/\bi\b/g, "I");
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function lowerFirst(value: string): string {
  return /^[A-Z][a-z]/.test(value) ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

export { ANSWER_SCORE, ChatKnowledge, SUGGEST_SCORE, commandEntries, faqEntries, joinNumbered, learnedEntry, taughtEntry };
export type { HelpCommand, KnowledgeEntry, KnowledgeMatch, KnowledgeSource };
