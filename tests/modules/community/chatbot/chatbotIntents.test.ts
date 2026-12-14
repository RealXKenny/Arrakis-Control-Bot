import { describe, expect, it } from "vitest";
import { detectIntent, extractMath } from "../../../../src/modules/community/chatbot/chatbotIntents.js";
import { evaluateExpression, formatNumber } from "../../../../src/modules/community/chatbot/chatbotMath.js";
import { parseSearchRequest } from "../../../../src/modules/community/chatbot/chatbotSearch.js";

const BOT = "100000000000000001";
const MEMBER = "200000000000000002";

describe("chatbot intents", () => {
  it("routes live questions to the bot's own lookups", () => {
    expect(detectIntent(`<@${BOT}> what's my level?`, BOT)).toEqual({ kind: "level" });
    expect(detectIntent(`<@${BOT}> what level is <@${MEMBER}>`, BOT)).toEqual({ kind: "level", userId: MEMBER });
    expect(detectIntent("show the level leaderboard", BOT).kind).toBe("levelTop");
    expect(detectIntent("who is the richest player", BOT).kind).toBe("solariTop");
    expect(detectIntent("when is the next coriolis storm?", BOT).kind).toBe("storm");
    expect(detectIntent("is the server up", BOT).kind).toBe("serverStatus");
    expect(detectIntent("how many players are online", BOT).kind).toBe("serverStatus");
    expect(detectIntent("what's new in the latest update", BOT).kind).toBe("whatsNew");
    expect(detectIntent("what's your uptime", BOT).kind).toBe("botInfo");
    expect(detectIntent("item id for stillsuit", BOT)).toEqual({ kind: "item", query: "stillsuit" });
  });

  it("handles the fun stuff", () => {
    expect(detectIntent("roll 2d20", BOT)).toEqual({ kind: "dice", count: 2, sides: 20 });
    expect(detectIntent("roll a dice", BOT)).toEqual({ kind: "dice", count: 1, sides: 6 });
    expect(detectIntent("roll 99d99999", BOT)).toEqual({ kind: "dice", count: 20, sides: 1_000 });
    expect(detectIntent("flip a coin", BOT).kind).toBe("coin");
    expect(detectIntent("pick pizza, tacos or sushi", BOT)).toEqual({ kind: "choose", options: ["pizza", "tacos", "sushi"] });
    expect(detectIntent("8ball will I find spice", BOT).kind).toBe("eightBall");
    expect(detectIntent("what time is it", BOT).kind).toBe("time");
    expect(detectIntent(`<@${BOT}> what is 12 * (3 + 4)?`, BOT)).toEqual({ kind: "math", expression: "12 * (3 + 4)" });
  });

  it("recognizes small talk only in short messages", () => {
    expect(detectIntent(`<@${BOT}>`, BOT).kind).toBe("greeting");
    expect(detectIntent("hey!", BOT).kind).toBe("greeting");
    expect(detectIntent("how are you?", BOT).kind).toBe("howAreYou");
    expect(detectIntent("who are you", BOT).kind).toBe("identity");
    expect(detectIntent("what can you do", BOT).kind).toBe("capabilities");
    expect(detectIntent("tell me a joke", BOT).kind).toBe("joke");
    expect(detectIntent("thanks!", BOT).kind).toBe("thanks");
    expect(detectIntent("good bot", BOT).kind).toBe("compliment");
    expect(detectIntent("bye", BOT).kind).toBe("farewell");
    expect(detectIntent("hey how do I link my game account to discord please", BOT).kind).toBe("unknown");
  });

  it("understands follow-ups", () => {
    expect(detectIntent("tell me more", BOT).kind).toBe("more");
    expect(detectIntent(`what about <@${MEMBER}>?`, BOT)).toEqual({ kind: "followUp", userId: MEMBER });
  });
});

describe("chatbot math", () => {
  it("only treats bare arithmetic as math", () => {
    expect(extractMath("what is 2+2")).toBe("2+2");
    expect(extractMath("3 x 4")).toBe("3 * 4");
    expect(extractMath("what is 2025")).toBeNull();
    expect(extractMath("is the server up 24/7")).toBeNull();
  });

  it("evaluates with precedence and refuses anything else", () => {
    expect(evaluateExpression("2 + 3 * 4")).toEqual({ ok: true, value: 14 });
    expect(evaluateExpression("(2 + 3) * 4")).toEqual({ ok: true, value: 20 });
    expect(evaluateExpression("2 ^ 3 ^ 2")).toEqual({ ok: true, value: 512 });
    expect(evaluateExpression("-3 + 10 % 4")).toEqual({ ok: true, value: -1 });
    expect(evaluateExpression("1 / 0")).toEqual({ ok: false, reason: "divideByZero" });
    expect(evaluateExpression("9 ^ 99")).toEqual({ ok: false, reason: "tooLarge" });
    expect(evaluateExpression("2 + process")).toEqual({ ok: false, reason: "invalid" });
    expect(evaluateExpression("(1 + 2")).toEqual({ ok: false, reason: "invalid" });
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
  });
});

describe("chatbot search requests", () => {
  it("pulls the real subject and a hint out of how people ask", () => {
    expect(parseSearchRequest("<@100000000000000001> Who is IShowSpeed from youtube google it")).toEqual({ subject: "ishowspeed", hint: "youtube" });
    expect(parseSearchRequest("Google who is KSI the youtuber")).toEqual({ subject: "ksi", hint: "youtuber" });
    expect(parseSearchRequest("can you google what a sandworm is")).toEqual({ subject: "sandworm" });
    expect(parseSearchRequest("what does melange mean")).toEqual({ subject: "melange" });
    expect(parseSearchRequest("tell me about the game dune awakening")).toEqual({ subject: "dune awakening", hint: "game" });
    expect(parseSearchRequest("who is Paul Atreides?")).toEqual({ subject: "paul atreides" });
    expect(parseSearchRequest("look up ornithopter")).toEqual({ subject: "ornithopter" });
  });
});

describe("detectIntent data sources", () => {
  it("reads currency conversions before math", () => {
    expect(detectIntent("100 usd to eur")).toEqual({ kind: "currency", amount: 100, from: "usd", to: "eur" });
    expect(detectIntent("convert 1,500 GBP into JPY?")).toEqual({ kind: "currency", amount: 1500, from: "gbp", to: "jpy" });
    expect(detectIntent("5 min to sec").kind).not.toBe("currency");
  });

  it("reads weather, news, definitions and Steam questions", () => {
    expect(detectIntent("what's the weather in New York?")).toEqual({ kind: "weather", place: "new york" });
    expect(detectIntent("how cold is it in Oslo right now")).toEqual({ kind: "weather", place: "oslo" });
    expect(detectIntent("london weather")).toEqual({ kind: "weather", place: "london" });
    expect(detectIntent("what's the news?")).toEqual({ kind: "news", topic: "top" });
    expect(detectIntent("tech headlines")).toEqual({ kind: "news", topic: "technology" });
    expect(detectIntent("define melange")).toEqual({ kind: "define", word: "melange" });
    expect(detectIntent("what does sietch mean?")).toEqual({ kind: "define", word: "sietch" });
    expect(detectIntent("steam dune awakening")).toEqual({ kind: "steam", game: "dune awakening" });
    expect(detectIntent("how many players are playing rust on steam")).toEqual({ kind: "steam", game: "rust" });
    expect(detectIntent("how much is elden ring on steam")).toEqual({ kind: "steam", game: "elden ring" });
  });
});
