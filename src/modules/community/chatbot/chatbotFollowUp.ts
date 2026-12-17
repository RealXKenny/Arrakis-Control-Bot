import { cleanText, type ChatIntent } from "./chatbotIntents.js";
import { parseSearchRequest } from "./chatbotSearch.js";

/**
 * Follow-up questions (#56). Members talk to the bot the way they talk to people: after "how big is the Deep Desert?"
 * comes "and what about the Polar Sink?". The rules-based chatbot matches each message on its own, so a short follow-up
 * like that has too little to go on. This module rewrites it into a whole question from the member's previous question
 * in the same conversation ("how big is the Polar Sink?") before the bot looks anything up.
 *
 * The rewrite is deliberately simple and predictable: the previous question's topic (what it was about) is swapped for
 * the follow-up's subject. When the topic is not known, the subject is put in front of the previous question, which
 * still steers the knowledge search towards the right entry. The language model, when it is on, also gets the earlier
 * messages as conversation history, so it follows along either way.
 */

/** "and what about the Polar Sink?", "how about Paris", "what about for console", "and the Hagga Basin?" */
const FOLLOW_UP = /^(?:(?:and|but|ok|okay|so|also)\s+)?(?:what|how)\s+about\s+(?:for\s+|in\s+|on\s+|at\s+)?(.+)$|^and\s+(?:for\s+|in\s+|on\s+|at\s+|with\s+)?(.+)$/;
/** A subject that only points back ("what about it", "and that") has nothing new to swap in. */
const POINTER = /^(?:it|that|this|them|those|these|him|her|me|you|us|there|then|now|more|else|everything|anything)$/;
const MAX_SUBJECT_WORDS = 6;
const MAX_TOPIC_WORDS = 4;
const MAX_QUESTION_LENGTH = 300;
/** Saying one of these starts the conversation over, the same as pressing **Start fresh**. */
const RESET = /^(?:reset|start (?:over|fresh|again)|new (?:topic|conversation|question)|forget (?:that|this|it|our (?:chat|conversation)|what i (?:said|asked)))$/;

/** The new subject of an elliptical follow-up, or null when the message is not one. Mentions are not follow-ups here. */
function followUpSubject(raw: string): string | null {
  if (/<@!?\d+>/.test(raw.replace(/^\s*<@!?\d+>\s*/, ""))) return null;
  const text = cleanText(raw);
  const match = FOLLOW_UP.exec(text);
  const subject = (match?.[1] ?? match?.[2])?.replace(/^(?:the|a|an)\s+/, "").trim();
  if (!subject || subject.length < 2 || subject.split(" ").length > MAX_SUBJECT_WORDS || POINTER.test(subject)) return null;
  return subject;
}

/** True when the member asked to start the conversation over. */
function isResetRequest(raw: string): boolean {
  return RESET.test(cleanText(raw));
}

/** The question as it is kept for the next follow-up: without bot mentions, on one line, at most 300 characters. */
function rememberedQuestion(raw: string): string {
  return raw.replace(/<@!?\d+>/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_QUESTION_LENGTH);
}

/**
 * What a question was about, so a follow-up can swap it: the subject of a lookup, or the name of a knowledge entry the
 * question mentions ("deep desert" in "how cold does the Deep Desert get?", from the **Deep Desert** entry). Only short
 * names count (at most four words, not a question), so an FAQ heading that repeats the whole question is never taken
 * for its topic. `titles` are the entries that matched, best first. Undefined when none is named in the question.
 */
function questionTopic(intent: ChatIntent, question: string, titles: readonly string[] = []): string | undefined {
  switch (intent.kind) {
    case "weather": return intent.place;
    case "define": return intent.word;
    case "item": return intent.query;
    case "steam": return intent.game;
    case "news": return intent.topic === "top" ? undefined : intent.topic;
    case "webSearch": return parseSearchRequest(intent.query).subject || undefined;
    default: break;
  }
  const asked = ` ${cleanText(question)} `;
  for (const title of titles) {
    if (title.includes("?")) continue;
    const name = cleanText(title).replace(/\s*\([^)]*\)\s*/g, " ").replace(/^(?:the|a|an)\s+/, "").trim();
    if (name.length >= 3 && name.split(" ").length <= MAX_TOPIC_WORDS && asked.includes(` ${name} `)) return name;
  }
  return undefined;
}

/**
 * The follow-up rewritten as a whole question from the previous one, or null when it is not a follow-up or there is
 * nothing to continue. The caller only passes a memory that is still fresh (10 minutes); only questions worth continuing
 * (knowledge questions and lookups with a subject) are kept in it.
 */
function resolveFollowUp(raw: string, previous: { question?: string; topic?: string } | undefined): { text: string; topic: string } | null {
  if (!previous?.question) return null;
  const subject = followUpSubject(raw);
  if (!subject) return null;
  const topic = previous.topic?.trim();
  if (topic) {
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(topic)}(?=$|[^\\p{L}\\p{N}])`, "iu");
    if (pattern.test(previous.question)) return { text: previous.question.replace(pattern, (_match, lead: string) => `${lead}${subject}`), topic: subject };
  }
  return { text: `${subject}: ${previous.question}`, topic: subject };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
}

export { followUpSubject, isResetRequest, questionTopic, rememberedQuestion, resolveFollowUp };
