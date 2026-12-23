import { describe, expect, it, vi } from "vitest";
import { buildFaqPanel } from "../../../../src/modules/community/faq/faqPanel.js";
import { ChatBrain, type ChatInput, type ChatSkills } from "../../../../src/modules/community/chatbot/ChatBrain.js";
import { ChatKnowledge, commandEntries, faqEntries, joinNumbered, taughtEntry } from "../../../../src/modules/community/chatbot/chatbotKnowledge.js";
import { gameWikiEntries, wikiPages } from "../../../../src/modules/community/chatbot/gameWikiSnapshot.js";
import { duneAwakeningEntries } from "../../../../src/modules/community/chatbot/duneAwakeningKnowledge.js";
import { timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline.js";

const NOW = Date.UTC(2026, 10, 27, 18, 0, 0);
const USER = "300000000000000003";
const OTHER = "400000000000000004";

function knowledge(): ChatKnowledge {
  return new ChatKnowledge([
    ...faqEntries(buildFaqPanel()),
    ...duneAwakeningEntries(),
    ...commandEntries([{ name: "music", description: "Play music in the music channel." }, { name: "server start", access: "Owner", description: "Start the game server." }]),
    taughtEntry({ id: "7", question: "When is movie night?", answer: "Movie night is every Friday at 8 PM ET, {name}." }),
  ]);
}

function input(text: string, overrides: Partial<ChatInput> = {}): ChatInput {
  return { text, seed: text, userId: USER, displayName: "Kenny", serverName: "Crimson Skies", isStaff: true, ...overrides };
}

function brain(skills: Partial<ChatSkills> = {}): ChatBrain {
  const base = knowledge();
  return new ChatBrain(() => base, { botInfo: () => ({ version: "2.0.3", uptimeMs: 26 * 3_600_000 + 5 * 60_000, pingMs: 42 }), ...skills }, () => NOW);
}

describe("ChatBrain", () => {
  it("answers FAQ questions in the member's own words", async () => {
    const reply = await brain().reply(input("is this server pvp?"));
    expect(reply.content).toMatch(/^\*\*Is crimson skies PvP or PvE\?\*\*\n/);
    expect(reply.content).toContain("PvP in the Deep Desert");
  });

  it("prefers a taught answer and fills in the asker's name", async () => {
    const reply = await brain().reply(input("when's movie night?"));
    expect(reply.content).toBe("Movie night is every Friday at 8 PM ET, Kenny.");
    expect(reply.usedEntryId).toBe("taught:7");
  });

  it("explains commands", async () => {
    expect((await brain().reply(input("how do I play music"))).content).toBe("Use `/music`: play music in the music channel.");
  });

  it("admits when it doesn't know, offers close matches and tells staff how to teach it", async () => {
    const staff = await brain().reply(input("purple elephants dancing"));
    expect(staff.content).toMatch(/I don't know|outside what I know|couldn't find|stumps me/);
    expect(staff.content).toContain("/chat teach");
    const member = await brain().reply(input("purple elephants dancing", { isStaff: false }));
    expect(member.content).not.toContain("/chat teach");
    expect(member.content).toContain("/help");
  });

  it("continues with the next match when asked for more", async () => {
    const first = await brain().reply(input("voice channels group"));
    expect(first.memory.matches?.length).toBeGreaterThan(1);
    const more = await brain().reply(input("more", { memory: first.memory }));
    expect(more.content).not.toBe(first.content);
    const expired = await brain().reply(input("more", { memory: { ...first.memory, at: NOW - 11 * 60_000 } }));
    expect(expired.content).toContain("That's everything");
  });

  it("looks up levels, including a follow-up about someone else", async () => {
    const level = vi.fn((userId: string) => Promise.resolve(userId === USER ? { level: 4, xp: 4_500, rank: 3, nextLevelXp: 6_250 } : { level: 1, xp: 300, rank: 20, nextLevelXp: 1_000 }));
    const mine = await brain({ level }).reply(input("what's my level"));
    expect(mine.content).toBe("You're level **4** with **4,500 XP**, rank **#3**. 1,750 XP to level 5.");
    const theirs = await brain({ level }).reply(input(`what about <@${OTHER}>?`, { memory: mine.memory }));
    expect(theirs.content).toContain(`<@${OTHER}> is level **1**`);
  });

  it("says when a feature isn't set up or a lookup fails, without leaking errors", async () => {
    expect((await brain().reply(input("what's my level"))).content).toBe("Leveling isn't turned on in this server.");
    const failing = brain({ storm: () => Promise.reject(new Error("ECONNREFUSED 10.0.0.5")) });
    const reply = await failing.reply(input("when is the next storm"));
    expect(reply.content).toBe("I couldn't reach that information right now. Try again in a minute.");
  });

  it("describes the storm stages with Discord timestamps", async () => {
    const H = 3_600_000;
    const timeline = (wipeAt: number, source: "console" | "schedule" = "console") => timelineFromWipe(wipeAt, source, NOW);
    const calm = timeline(NOW + 48 * H);
    const reply = await brain({ storm: () => Promise.resolve(calm) }).reply(input("storm?"));
    expect(reply.content).toContain(`<t:${calm.warningAt / 1_000}:R>`);
    expect(reply.content).toContain("wipes the Deep Desert");
    const warning = await brain({ storm: () => Promise.resolve(timeline(NOW + 12 * H)) }).reply(input("storm?"));
    expect(warning.content).toContain("Storm warning");
    const active = await brain({ storm: () => Promise.resolve(timeline(NOW + H, "schedule")) }).reply(input("storm?"));
    expect(active.content).toContain("raging right now");
    expect(active.content).toContain("weekly reset schedule");
    const after = await brain({ storm: () => Promise.resolve(timeline(NOW + 7 * 24 * H - H)) }).reply(input("storm?"));
    expect(after.content).toContain("Deep Desert was reset");
  });

  it("does math, dice and time without any outside service", async () => {
    expect((await brain().reply(input("what is 12 * (3 + 4)?"))).content).toBe("`12 * (3 + 4)` = **84**");
    expect((await brain().reply(input("1/0"))).content).toContain("Kwisatz Haderach");
    expect((await brain().reply(input("roll 3d6"))).content).toMatch(/^🎲 3d6: \d, \d, \d = \*\*\d+\*\*$/);
    expect((await brain().reply(input("what time is it"))).content).toBe(`It's <t:${NOW / 1_000}:F> in your time zone.`);
    expect((await brain().reply(input("uptime?"))).content).toBe("I'm running **v2.0.3** and have been up for 1d 2h 5m. Gateway ping is 42 ms.");
  });

  it("keeps the same wording for the same message and escapes names", async () => {
    const one = await brain().reply(input("hello", { seed: "abc", displayName: "*Kenny*" }));
    const two = await brain().reply(input("hello", { seed: "abc", displayName: "*Kenny*" }));
    expect(one.content).toBe(two.content);
    expect(one.content).toContain("\\*Kenny\\*");
  });

  it("finds item IDs from the bundled catalog", async () => {
    const reply = await brain({ items: () => [{ name: "Stillsuit Mask", id: "Stillsuit_Mask_T1", detail: "armor" }] }).reply(input("item id for stillsuit mask"));
    expect(reply.content).toContain("`Stillsuit_Mask_T1`");
  });
});

describe("ChatBrain feelings", () => {
  it("says how it feels and reports how a message made it feel", async () => {
    const happy = await brain().reply(input("how are you?", { mood: 50 }));
    expect(happy.content).toMatch(/great|Happy|good/);
    expect(happy.feeling).toBe("chat");
    const hurt = await brain().reply(input("how do you feel", { mood: -80 }));
    expect(hurt.content).toContain("Right now:");
    expect(hurt.content).toMatch(/rough|hurt/);
    expect((await brain().reply(input("thanks!"))).feeling).toBe("thanks");
  });

  it("is hurt by rudeness but never rude back, and warms up to friends", async () => {
    const insult = await brain().reply(input("you suck", { mood: -50 }));
    expect(insult.feeling).toBe("insult");
    expect(insult.content).not.toMatch(/stupid|idiot|shut up/i);
    expect((await brain().reply(input("good bot", { mood: -50 }))).content).toMatch(/needed that|feel better|turned my day/);
    expect((await brain().reply(input("hey", { rapport: 30 }))).content).toMatch(/good to see you|favorite person|nice to see you again/);
  });

  it("only speaks up unasked when it is confident", async () => {
    const quiet = await brain().autoReply(input("purple elephants dancing?"), 0.5);
    expect(quiet).toBeNull();
    const smallTalk = await brain().autoReply(input("how are you?"), 0.5);
    expect(smallTalk).toBeNull();
    const faq = await brain().autoReply(input("Is crimson skies PvP or PvE?"), 0.5);
    expect(faq?.content).toContain("PvP in the Deep Desert");
  });
});

describe("ChatBrain web lookups", () => {
  const found = { title: "Paul Atreides", summary: "Paul Atreides is the protagonist of Dune.", url: "https://en.wikipedia.org/wiki/Paul_Atreides", source: "Wikipedia" };

  it("looks a question up online when it doesn't know, with the source", async () => {
    const web = vi.fn(() => Promise.resolve(found));
    const reply = await brain({ web }).reply(input("who is Paul Atreides?"));
    expect(web).toHaveBeenCalledWith("paul atreides", undefined);
    expect(reply.content).toBe("**Paul Atreides** is the protagonist of Dune.");
  });

  it("prefers its own knowledge and searches on request", async () => {
    const web = vi.fn(() => Promise.resolve(found));
    await brain({ web }).reply(input("is this server pvp?"));
    expect(web).not.toHaveBeenCalled();
    await brain({ web }).reply(input("search for paul atreides"));
    expect(web).toHaveBeenCalledWith("paul atreides", undefined);
    await brain({ web }).reply(input("Who is IShowSpeed from youtube google it"));
    expect(web).toHaveBeenLastCalledWith("ishowspeed", "youtube");
    await brain({ web }).reply(input("google who is KSI the youtuber"));
    expect(web).toHaveBeenLastCalledWith("ksi", "youtuber");
  });

  it("explains when a search finds nothing or is busy, and skips the web for unasked answers unless allowed", async () => {
    expect((await brain({ web: () => Promise.resolve(null) }).reply(input("look up zzqx"))).content).toBe('I looked it up but couldn\'t find anything clearly about "zzqx".');
    expect((await brain({ web: () => Promise.reject(new Error("busy")) }).reply(input("google spice"))).content).toContain("Give me a moment");
    expect((await brain().reply(input("search for spice"))).content).toBe("Web lookups are turned off on this server.");
    const web = vi.fn(() => Promise.resolve(found));
    expect(await brain({ web }).autoReply(input("who is Paul Atreides?"), 0.5)).toBeNull();
    expect((await brain({ web }).autoReply(input("who is Paul Atreides?"), 0.5, true))?.content).toContain("Paul Atreides");
  });
});

describe("ChatKnowledge", () => {
  it("adds and forgets taught answers", () => {
    const base = knowledge();
    base.add(taughtEntry({ id: "8", question: "Who runs the server?", answer: "Kenny does." }));
    expect(base.search("who runs the server")[0]).toMatchObject({ entry: { id: "taught:8" }, score: 1 });
    base.remove("taught:8");
    expect(base.search("who runs the server").some((match) => match.entry.id === "taught:8")).toBe(false);
  });

  it("reads every FAQ section from the FAQ panel", () => {
    const entries = faqEntries(buildFaqPanel());
    expect(entries[0]?.title).toBe("About the server");
    expect(entries.map((entry) => entry.title)).toContain("How do I get started?");
    expect(entries.every((entry) => entry.answer.length > 0)).toBe(true);
  });
});

describe("ChatBrain data sources", () => {
  it("answers weather, Steam, currency and news questions from the data sources", async () => {
    const skills: Partial<ChatSkills> = {
      weather: () => Promise.resolve({ place: "Oslo, Norway", temperatureC: -2, feelsLikeC: -6, humidity: 70, windKmh: 16, conditions: "light snow", highC: 0, lowC: -5 }),
      steam: () => Promise.resolve({ name: "Dune: Awakening", price: "$49.99", url: "https://store.steampowered.com/app/1172710/", players: 12345 }),
      convert: () => Promise.resolve({ amount: 100, from: "USD", to: "EUR", result: 92.345, date: "2026-11-27" }),
      news: () => Promise.resolve([{ title: "Big [story]", url: "https://www.bbc.co.uk/news/1" }]),
    };
    const weather = await brain(skills).reply(input("weather in oslo"));
    expect(weather.content).toContain("It's **-2°C (28°F)** and light snow in **Oslo, Norway**. Feels like -6°C (21°F), high 0°C (32°F), low -5°C (23°F)");
    expect((await brain(skills).reply(input("steam dune awakening"))).content).toBe("**Dune: Awakening** on Steam. It costs **$49.99**. **12,345** people are playing right now.");
    expect((await brain(skills).reply(input("100 usd to eur"))).content).toMatch(/^100 USD is about \*\*92\.35 EUR\*\*/);
    expect((await brain(skills).reply(input("news"))).content).toBe("**Top headlines**\n- [Big story](<https://www.bbc.co.uk/news/1>)");
  });

  it("defines words, and looks names up online when the dictionary has nothing", async () => {
    const define = vi.fn((word: string) => Promise.resolve(word === "melange" ? { word, partOfSpeech: "noun", definitions: ["A mixture."], url: "https://en.wiktionary.org/wiki/melange" } : null));
    const web = vi.fn(() => Promise.resolve({ title: "Sietch", summary: "A sietch is a Fremen community.", url: "https://dune.fandom.com/wiki/Sietch", source: "Dune Wiki" }));
    expect((await brain({ define, web }).reply(input("define melange"))).content).toBe("**melange** *(noun)*\nA mixture.");
    expect((await brain({ define, web }).reply(input("what does sietch mean"))).content).toContain("A **sietch** is a Fremen community.");
  });

  it("tells a fresh joke when it can, and falls back to its own", async () => {
    expect((await brain({ joke: () => Promise.resolve("I'm reading a book on anti-gravity.") }).reply(input("tell me a joke"))).content).toBe("I'm reading a book on anti-gravity.");
    expect((await brain({ joke: () => Promise.reject(new Error("busy")) }).reply(input("tell me a joke"))).content.length).toBeGreaterThan(5);
  });
});

describe("ChatBrain with its language model", () => {
  it("lets the model answer with notes from its knowledge and the web, and keeps staff answers as written", async () => {
    const think = vi.fn((request: { system: string; history: readonly unknown[]; message: string }) => Promise.resolve(`thought about ${request.message}`));
    const web = vi.fn(() => Promise.resolve({ title: "Sandworm", summary: "Giant worms of Arrakis.", url: "https://dune.fandom.com/wiki/Sandworm", source: "Dune Wiki" }));
    const reply = await brain({ think, web }).reply(input("how big do sandworms get?"));
    expect(reply.content).toBe("thought about how big do sandworms get?");
    expect(think.mock.calls[0]![0].system).toContain("[Dune Wiki: Sandworm] Giant worms of Arrakis.");
    expect(think.mock.calls[0]![0].system).toContain("Crimson Skies");

    const taught = await brain({ think }).reply(input("when's movie night?"));
    expect(taught.content).toBe("Movie night is every Friday at 8 PM ET, Kenny.");
  });

  it("remembers the conversation for the model and falls back to the rules when it can't answer", async () => {
    const think = vi.fn(() => Promise.resolve("Doing great, thanks!"));
    const first = await brain({ think }).reply(input("how are you?"));
    expect(first.content).toBe("Doing great, thanks!");
    expect(first.memory.history).toEqual([{ user: "how are you?", bot: "Doing great, thanks!" }]);
    await brain({ think }).reply(input("and you?", { memory: first.memory }));
    expect((think.mock.calls[1] as unknown as [{ history: unknown[] }])[0].history).toEqual([{ user: "how are you?", bot: "Doing great, thanks!" }]);

    const silent = await brain({ think: () => Promise.resolve(null) }).reply(input("how are you?"));
    expect(silent.content.length).toBeGreaterThan(3);
    expect(silent.content).not.toBe("Doing great, thanks!");
  });
});

describe("ChatBrain grounding its model in sources", () => {
  it("searches before the model answers, even without a question mark, and cites what it read", async () => {
    const think = vi.fn((request: { system: string }) => Promise.resolve(request.system.includes("December 18, 2026") ? "Dune: Part Three is scheduled for December 18, 2026." : "I don't know."));
    const research = vi.fn(() => Promise.resolve([
      { title: "Dune: Part Three", summary: "Dune: Part Three is an upcoming film directed by Denis Villeneuve. It is scheduled to be released on December 18, 2026.", url: "https://en.wikipedia.org/wiki/Dune:_Part_Three", source: "Wikipedia" },
      { title: "Dune Messiah", summary: "Dune Messiah is a 1969 novel by Frank Herbert.", url: "https://en.wikipedia.org/wiki/Dune_Messiah", source: "Wikipedia" },
    ]));
    const web = vi.fn(() => Promise.resolve(null));
    const reply = await brain({ think, research, web }).reply(input("Dune Part 3"));
    expect(research).toHaveBeenCalledWith("Dune Part 3");
    expect(reply.content).toBe("Dune: Part Three is scheduled for December 18, 2026.");
    expect(think.mock.calls[0]![0].system).toMatch(/out of date/);
  });

  it("knows the game: a scout ornithopter is a Dune: Awakening vehicle, said as written, model or not", async () => {
    const think = vi.fn(() => Promise.resolve("A scout ornithopter is a speeder bike from Star Wars."));
    for (const skills of [{}, { think }]) {
      const reply = await brain(skills).reply(input("what is a scout ornithopter?", { source: "game" }));
      expect(reply.content).toContain("light aerial vehicle in Dune: Awakening");
      expect(reply.usedEntryId).toBe("game:scout-ornithopter");
    }
    expect(think).not.toHaveBeenCalled();
    expect((await brain().reply(input("what vehicles are there"))).content).toContain("Sandbike");
  });

  it("tells the model it's the Dune: Awakening bot and never lets it guess with nothing to go on", async () => {
    const think = vi.fn(() => Promise.resolve("Made-up answer."));
    const research = vi.fn(() => Promise.resolve([]));
    const guessed = await brain({ think, research }).reply(input("what is the zorblax quantum flux capacitor?"));
    expect(research).toHaveBeenCalled();
    expect(think).not.toHaveBeenCalled();
    expect(guessed.content).not.toContain("Made-up answer.");

    const found = vi.fn(() => Promise.resolve([{ title: "Zorblax", summary: "Zorblax is a thing from somewhere far away indeed.", url: "https://example.test/z", source: "Wikipedia" }]));
    await brain({ think, research: found }).reply(input("what is the zorblax quantum flux capacitor?", { source: "game" }));
    const system = (think.mock.calls[0] as unknown as [{ system: string }])[0].system;
    expect(system).toContain("open-world survival MMO");
    expect(system).toContain("Never say they come from Star Wars");
    expect(system).toContain("inside the game's chat");
  });

  it("doesn't search for small talk", async () => {
    const research = vi.fn(() => Promise.resolve([]));
    await brain({ think: () => Promise.resolve("Hey!"), research }).reply(input("thanks so much for helping me today friend"));
    expect(research).not.toHaveBeenCalled();
  });
});

describe("ChatBrain game release questions", () => {
  it("knows when each chapter and update came out, telling Chapter 2 from Chapter 3", async () => {
    expect(joinNumbered("When was Chapter two out? Update 1.2!")).toBe("When was chapter2 out? update1x2!");
    const chapter2 = await brain().reply(input("Arrakis, when was Chapter 2 for Dune: Awakening released?", { source: "game" }));
    expect(chapter2.usedEntryId).toBe("game:chapter-2");
    expect(chapter2.content).toContain("11 September 2025");
    expect((await brain().reply(input("when did chapter 3 come out?"))).usedEntryId).toBe("game:chapter-3");
    expect((await brain().reply(input("when did dune awakening release?"))).content).toContain("10 June 2025");
  });

  it("never tells players to check the wiki themselves", async () => {
    const think = vi.fn(() => Promise.resolve("ok"));
    const research = vi.fn(() => Promise.resolve([{ title: "Spice", summary: "Spice is harvested from spice blows across the desert.", url: "https://example.test/s", source: "Dune: Awakening Wiki" }]));
    await brain({ think, research }).reply(input("how many spice blows spawn per hour in the hagga basin?", { source: "game" }));
    const system = (think.mock.calls[0] as unknown as [{ system: string }])[0].system;
    expect(system).toContain("never tell anyone to check the wiki");
    expect(system).not.toMatch(/suggest the game wiki/);
  });
});

describe("Game wiki snapshot", () => {
  it("reads only well-formed pages and answers from them when asked, but never unasked", async () => {
    expect(wikiPages({ pages: [{ title: "Sietch", text: "A sietch is a Fremen community hidden in the rocks." }, { title: 5 }, { title: "Short", text: "tiny" }, { title: "Sietch", text: "duplicate page text that is long enough" }] })).toEqual([{ title: "Sietch", text: "A sietch is a Fremen community hidden in the rocks." }]);
    expect(wikiPages(null)).toEqual([]);
    expect(gameWikiEntries("/nonexistent/awakening-wiki.json")).toEqual([]);

    const entries = [{ id: "wiki:Mysa Tarill", source: "wiki" as const, title: "Mysa Tarill", answer: "Mysa Tarill is a location in the Hagga Basin where players find old research stations.", keywords: "dune awakening" }];
    const local = new ChatKnowledge(entries);
    const wikiBrain = new ChatBrain(() => local, { botInfo: () => ({ version: "2.0.23", uptimeMs: 1, pingMs: null }) }, () => NOW);
    expect((await wikiBrain.reply(input("what is mysa tarill?"))).content).toContain("old research stations");
    expect(await wikiBrain.autoReply(input("what is mysa tarill?"), 0.2)).toBeNull();
  });

  it("ships a snapshot with well over 150 game wiki pages", () => {
    const entries = gameWikiEntries();
    expect(entries.length).toBeGreaterThan(150);
    expect(entries.some((entry) => entry.title === "Update 1.2")).toBe(true);
  });
});

describe("ChatBrain conversation memory (#56)", () => {
  /** Asks each message in turn, carrying the memory like the service does, and returns every reply. */
  async function talk(chat: ChatBrain, texts: string[], start = input("").memory) {
    let memory = start;
    const replies = [];
    for (const text of texts) {
      const reply = await chat.reply(input(text, { memory }));
      memory = reply.memory;
      replies.push(reply);
    }
    return replies;
  }

  it("answers a follow-up from the earlier question", async () => {
    const [first, second] = await talk(brain(), ["what is the deep desert?", "and what about the Polar Sink?"]);
    expect(first!.content).toContain("The Deep Desert is");
    expect(second!.content).toContain("The Polar Sink is");
    expect(second!.memory).toMatchObject({ question: "what is the polar sink?", topic: "polar sink" });
    expect(second!.memory.history?.map((turn) => turn.user)).toEqual(["what is the deep desert?", "and what about the Polar Sink?"]);
  });

  it("keeps the question through small talk, and continues lookups", async () => {
    const weather = vi.fn((place: string) => Promise.resolve({ place, temperatureC: 10, feelsLikeC: null, humidity: null, windKmh: null, conditions: "clear", highC: null, lowC: null }));
    const replies = await talk(brain({ weather }), ["what is a sandbike", "thanks!", "and the buggy?", "weather in london", "what about paris?"]);
    expect(replies[2]!.content).toContain("The Buggy is");
    expect(weather.mock.calls.map(([place]) => place)).toEqual(["london", "paris"]);
  });

  it("forgets after 10 minutes and when asked to start over", async () => {
    const chat = brain();
    const [first] = await talk(chat, ["what is the deep desert?"]);
    const stale = await chat.reply(input("and what about the Polar Sink?", { memory: { ...first!.memory, at: NOW - 10 * 60_000 } }));
    expect(stale.memory.history).toHaveLength(1);
    expect(stale.memory.question).toBe("and what about the Polar Sink?");

    const [, reset, after] = await talk(chat, ["what is the deep desert?", "start over", "and what about the hagga basin?"]);
    expect(reset!.content).toBe("Okay, fresh start. What would you like to know?");
    expect(reset!.memory).toEqual({ lastKind: "unknown", at: NOW });
    expect(after!.memory.history).toHaveLength(1);
  });

  it("gives the language model the rewritten question and the earlier messages", async () => {
    const think = vi.fn<(request: { system: string; history: readonly { user: string; bot: string }[]; message: string }) => Promise<string>>(() => Promise.resolve("It's cold up there."));
    // Member answers (not staff-written or game facts) go through the model, so it sees the follow-up.
    const learned = new ChatKnowledge([
      { id: "learned:1", source: "learned", title: "How cold does the Deep Desert get at night?", answer: "Freezing, bring a coat." },
      { id: "learned:2", source: "learned", title: "How cold does the Polar Sink get at night?", answer: "Colder still." },
      { id: "deep-desert", source: "wiki", title: "Deep Desert", answer: "The endgame region." },
    ]);
    const chat = new ChatBrain(() => learned, { botInfo: () => ({ version: "2.0.3", uptimeMs: 1, pingMs: 1 }), think }, () => NOW);
    const [, second] = await talk(chat, ["how cold does the deep desert get at night?", "and what about the polar sink?"]);
    expect(second!.content).toBe("It's cold up there.");
    const request = think.mock.calls.at(-1)![0];
    expect(request.message).toBe("how cold does the polar sink get at night?");
    expect(request.history.map((turn) => turn.user)).toEqual(["how cold does the deep desert get at night?"]);
  });
});

describe("wiki article detail for the AI model", () => {
  it("is kept beside the short answer and dropped when missing", () => {
    expect(wikiPages({ pages: [{ title: "Spice", text: "Spice is the most valuable resource.", detail: "Spice is the most valuable resource.  It is refined at a Spice Refinery." }, { title: "Water", text: "Water keeps you alive on Arrakis." }] })).toEqual([
      { title: "Spice", text: "Spice is the most valuable resource.", detail: "Spice is the most valuable resource. It is refined at a Spice Refinery." },
      { title: "Water", text: "Water keeps you alive on Arrakis." },
    ]);
  });
});
