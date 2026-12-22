import { easternStamp } from "../../shared/time/eastern.js";
import type { GameChatAiConfig } from "../../infrastructure/config/gameChatAi.js";

/** What the assistant needs from the chatbot: one answer to one question. */
export interface GameChatAnswerer {
  answer(input: { guildId: string; channelId: string; text: string; seed: string; userId: string; displayName: string; serverName: string; isStaff: boolean; source: "game" }): Promise<string>;
}

/** Where a question was asked and the answer goes: a map's chat, or one game guild's chat. */
export type GameChatPlace = { kind: "map"; map: string } | { kind: "guild"; exchange: string; guildId: string };

export function placeKey(place: GameChatPlace): string {
  return place.kind === "map" ? place.map : place.exchange;
}

export interface GameChatAssistantDeps {
  /** The chatbot, looked up on each question because it is created after the bridge. */
  answerer: () => GameChatAnswerer | undefined;
  /** Discord server whose knowledge answers questions from this place, or undefined to stay quiet. */
  guildFor: (place: GameChatPlace) => { id: string; name: string } | undefined;
  playerName: (sender: string) => Promise<string>;
  /** Posts the answer in the same game chat the question came from. */
  say: (place: GameChatPlace, text: string) => Promise<void>;
  /** Posts a map chat answer in the map's Discord bridge channel(s), where the question already shows. Guild chat stays private. */
  mirror: (place: GameChatPlace, speaker: string, text: string) => Promise<void>;
  warn: (message: string) => void;
  now?: () => number;
}

/** Most questions being thought about at once, across every map. */
const MAX_IN_FLIGHT = 3;
const MAX_QUESTION_LENGTH = 500;
const MAX_REMEMBERED = 2_000;

/**
 * The question in a map chat message that starts with the trigger word, such as
 * "Arrakis when is the next storm?" or "@arrakis, what does a stillsuit do". Returns
 * null when the message isn't for the assistant, and "" when only the word was typed.
 */
export function parseGameQuestion(text: string, trigger: string): string | null {
  const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const match = new RegExp(`^\\s*[@!]?${escaped}(?=$|[\\s,:;!?.\\-])[\\s,:;!?.\\-]*([\\s\\S]*)$`, "iu").exec(text);
  return match ? match[1]!.trim().slice(0, MAX_QUESTION_LENGTH) : null;
}

/**
 * Turns a chatbot answer written for Discord into one plain line for game chat: no Markdown,
 * mentions, custom emoji, timestamps or links, and no longer than `max` characters,
 * cut at the end of a sentence where possible.
 */
export function toGameChatText(markdown: string, max: number): string {
  let text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<t:(\d+)(?::[tTdDfFR])?>/g, (_, seconds: string) => easternStamp(Number(seconds) * 1_000))
    .replace(/<a?:\w+:\d+>/g, "")
    .replace(/<(?:@[!&]?|#)\d+>/g, "")
    .replace(/<\/([\w -]+):\d+>/g, "/$1")
    .replace(/\[([^\]]+)\]\(<?https?:\/\/[^)\s>]+>?\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|-#\s+)/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "• ")
    .replace(/(\*\*|__|~~|\|\||\*|`)/g, "")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  text = [...text].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? " " : c)).join("");
  const characters = [...text];
  if (characters.length <= max) return text;
  text = characters.slice(0, max - 1).join("");
  const sentenceEnd = Math.max(text.lastIndexOf(". "), text.lastIndexOf("! "), text.lastIndexOf("? "));
  // Dev note: Better a whole sentence than half a sandworm.
  return sentenceEnd >= max * 0.5 ? text.slice(0, sentenceEnd + 1) : text.trimEnd() + "…";
}

/**
 * Answers questions players ask in game map chat. It reuses the chatbot (its knowledge,
 * live skills, web lookups and, when `CHATBOT_AI` is on, the local model) and replies in the
 * same chat: map chat (mirrored to Discord next to the relayed question) or the asker's guild chat.
 */
export class GameChatAssistant {
  private readonly lastAsked = new Map<string, number>();
  private readonly mapAnswers = new Map<string, number[]>();
  private readonly busyPlayers = new Set<string>();
  private readonly handled = new Set<string>();
  private inFlight = 0;
  private readonly now: () => number;

  public constructor(private readonly config: GameChatAiConfig, private readonly deps: GameChatAssistantDeps) {
    this.now = deps.now ?? Date.now;
  }

  /**
   * Looks at one map chat message. Returns a promise for the answer when the message was a
   * question for the assistant and one is on its way, or null when it was ignored.
   */
  public consider(place: GameChatPlace, chat: { id: string; sender: string; text: string }): Promise<void> | null {
    const question = parseGameQuestion(chat.text, this.config.trigger);
    if (question === null) return null;
    const answerer = this.deps.answerer();
    const guild = this.deps.guildFor(place);
    const map = placeKey(place);
    if (!answerer || !guild) return null;
    if (this.handled.has(chat.id)) return null;
    remember(this.handled, chat.id);
    if (this.busyPlayers.has(chat.sender) || this.inFlight >= MAX_IN_FLIGHT) return null;
    const now = this.now();
    const last = this.lastAsked.get(chat.sender);
    if (last !== undefined && now - last < this.config.cooldownSeconds * 1_000) return null;
    const recent = (this.mapAnswers.get(map) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= this.config.perMapPerMinute) return null;
    recent.push(now);
    this.mapAnswers.set(map, recent);
    this.lastAsked.delete(chat.sender);
    this.lastAsked.set(chat.sender, now);
    if (this.lastAsked.size > MAX_REMEMBERED) this.lastAsked.delete(this.lastAsked.keys().next().value!);

    this.busyPlayers.add(chat.sender);
    this.inFlight += 1;
    return this.reply(place, chat, question, answerer, guild).finally(() => {
      this.busyPlayers.delete(chat.sender);
      this.inFlight -= 1;
    });
  }

  private async reply(place: GameChatPlace, chat: { id: string; sender: string }, question: string, answerer: GameChatAnswerer, guild: { id: string; name: string }): Promise<void> {
    const player = (await this.deps.playerName(chat.sender).catch(() => chat.sender)).replace(/[\r\n]/g, " ").slice(0, 60);
    const raw = question
      ? await answerer.answer({ guildId: guild.id, channelId: `game:${placeKey(place)}`, text: question, seed: chat.id, userId: `game:${chat.sender}`, displayName: player, serverName: guild.name, isStaff: false, source: "game" })
      : `Ask me anything after my name, for example "${this.config.trigger} when is the next storm?"`;
    const prefix = `${this.config.tag ? `[${this.config.tag}] ` : ""}${player} `;
    const answer = toGameChatText(raw, Math.max(20, this.config.maxLength - [...prefix].length));
    if (!answer) return;
    try {
      await this.deps.say(place, prefix + answer);
    } catch {
      this.deps.warn(place.kind === "map" ? `Game chat AI could not confirm its answer reached map chat on ${place.map}.` : "Game chat AI could not confirm its answer reached guild chat.");
      return;
    }
    await this.deps.mirror(place, this.config.tag || "Arrakis AI", `${player} ${answer}`).catch(() => undefined);
  }
}

function remember(set: Set<string>, id: string): void {
  set.add(id);
  if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value!);
}
