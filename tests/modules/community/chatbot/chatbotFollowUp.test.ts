import { describe, expect, it } from "vitest";

import { followUpSubject, isResetRequest, questionTopic, rememberedQuestion, resolveFollowUp } from "../../../../src/modules/community/chatbot/chatbotFollowUp.js";

describe("chatbot follow-ups (#56)", () => {
  it("finds the new subject of a short follow-up", () => {
    expect(followUpSubject("and what about the Polar Sink?")).toBe("polar sink");
    expect(followUpSubject("How about Paris")).toBe("paris");
    expect(followUpSubject("and the buggy?")).toBe("buggy");
    expect(followUpSubject("what about for console?")).toBe("console");
    expect(followUpSubject("<@100000000000000001> and what about the Deep Desert?")).toBe("deep desert");
  });

  it("leaves whole questions, pointers and member mentions alone", () => {
    expect(followUpSubject("what is the deep desert?")).toBeNull();
    expect(followUpSubject("what about it?")).toBeNull();
    expect(followUpSubject("and")).toBeNull();
    expect(followUpSubject("what about <@300000000000000003>?")).toBeNull();
    expect(followUpSubject("and what about the long list of things I wanted to ask you today?")).toBeNull();
  });

  it("swaps the previous topic for the new subject, or puts the subject first", () => {
    expect(resolveFollowUp("and what about the Polar Sink?", { question: "how big is the Deep Desert?", topic: "deep desert" })).toEqual({ text: "how big is the polar sink?", topic: "polar sink" });
    expect(resolveFollowUp("what about paris", { question: "weather in london", topic: "london" })).toEqual({ text: "weather in paris", topic: "paris" });
    expect(resolveFollowUp("and the buggy?", { question: "how many seats does it have?" })).toEqual({ text: "buggy: how many seats does it have?", topic: "buggy" });
    // The topic must match whole words: "sand" is not swapped inside "sandbike".
    expect(resolveFollowUp("what about spice?", { question: "is the sandbike fast?", topic: "sand" })?.text).toBe("spice: is the sandbike fast?");
    expect(resolveFollowUp("and what about the Polar Sink?", undefined)).toBeNull();
    expect(resolveFollowUp("and what about the Polar Sink?", { topic: "deep desert" })).toBeNull();
  });

  it("names what a question was about", () => {
    expect(questionTopic({ kind: "weather", place: "london" }, "weather in london")).toBe("london");
    expect(questionTopic({ kind: "steam", game: "dune awakening" }, "dune awakening steam players")).toBe("dune awakening");
    expect(questionTopic({ kind: "news", topic: "top" }, "news")).toBeUndefined();
    expect(questionTopic({ kind: "unknown" }, "how big is the Deep Desert?", ["Deep Desert"])).toBe("deep desert");
    expect(questionTopic({ kind: "unknown" }, "how big is it?", ["Deep Desert"])).toBeUndefined();
    // A heading that is the whole question is not a topic; the next short name the question mentions is.
    expect(questionTopic({ kind: "unknown" }, "how cold does the deep desert get?", ["How cold does the Deep Desert get?", "Deep Desert"])).toBe("deep desert");
    expect(questionTopic({ kind: "unknown" }, "when did update 1.5 come out?", ["Update 1.5 (console launch)"])).toBe("update 1.5");
    expect(questionTopic({ kind: "unknown" }, "how big is it?")).toBeUndefined();
  });

  it("recognises a request to start over and keeps questions short", () => {
    for (const text of ["reset", "Start over", "start fresh!", "new topic", "forget that"]) expect(isResetRequest(text), text).toBe(true);
    for (const text of ["reset my password", "start the server", "forget"]) expect(isResetRequest(text), text).toBe(false);
    expect(rememberedQuestion("<@100000000000000001>   what is\nspice?")).toBe("what is spice?");
    expect(rememberedQuestion("x".repeat(500))).toHaveLength(300);
  });
});
