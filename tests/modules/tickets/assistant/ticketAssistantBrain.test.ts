import { describe, expect, it, vi } from "vitest";

import type { KnowledgeMatch } from "../../../../src/modules/community/chatbot/chatbotKnowledge";
import { decideTicketReply, wantsHuman, type TicketAdvisor, type TicketTurnInput } from "../../../../src/modules/tickets/assistant/ticketAssistantBrain";

const ticket = { subject: "Can't link my account", category: "Account & Linking", description: "The link panel says my code is wrong every time I try.", stepsTried: "", impact: "I can't verify." };

function input(overrides: Partial<TicketTurnInput> = {}): TicketTurnInput {
  return { ticket, guildId: "1", serverName: "Arrakis", displayName: "Chani", history: [], repliesSoFar: 0, maxReplies: 3, usedEntryIds: new Set(), now: Date.UTC(2026, 11, 2), ...overrides };
}

function match(id: string, score: number, source: KnowledgeMatch["entry"]["source"] = "faq"): KnowledgeMatch {
  return { entry: { id, source, title: `How to ${id}`, answer: `Do the ${id} steps.` }, score };
}

describe("ticket helper requests for a person", () => {
  it.each(["can I talk to a human please", "I want staff", "this didn't help", "it's still not working", "Ich möchte mit einem Mitarbeiter sprechen", "je veux une vraie personne"])("hands over on %s", (text) => {
    expect(wantsHuman(text)).toBe(true);
  });

  it.each(["thanks, that worked", "where do I find the link code?", "my character is called Stilgar"])("keeps helping on %s", (text) => {
    expect(wantsHuman(text)).toBe(false);
  });
});

describe("ticket helper decisions", () => {
  it("hands over when the member asks for a person, without searching", async () => {
    const advisor: TicketAdvisor = { search: vi.fn(() => Promise.resolve([])) };
    await expect(decideTicketReply(input({ text: "talk to a real person" }), advisor)).resolves.toEqual({ kind: "handoff", reason: "member-asked" });
    expect(advisor.search).not.toHaveBeenCalled();
  });

  it("hands over after its last answer", async () => {
    await expect(decideTicketReply(input({ text: "ok and now?", repliesSoFar: 3 }), { search: () => Promise.resolve([match("link", 0.9)]) })).resolves.toEqual({ kind: "handoff", reason: "limit" });
  });

  it("answers the ticket form from a strong FAQ match without a model", async () => {
    const decision = await decideTicketReply(input(), { search: () => Promise.resolve([match("link", 0.8)]) });
    expect(decision).toMatchObject({ kind: "answer", usedEntryId: "link" });
    expect(decision.kind === "answer" && decision.content).toContain("Do the link steps.");
  });

  it("hands over instead of guessing from weak, learned or repeated answers", async () => {
    await expect(decideTicketReply(input(), { search: () => Promise.resolve([match("link", 0.3)]) })).resolves.toEqual({ kind: "handoff", reason: "unsure" });
    await expect(decideTicketReply(input(), { search: () => Promise.resolve([match("chat", 0.9, "learned")]) })).resolves.toEqual({ kind: "handoff", reason: "unsure" });
    await expect(decideTicketReply(input({ text: "where?", usedEntryIds: new Set(["link"]) }), { search: () => Promise.resolve([match("link", 0.9)]) })).resolves.toEqual({ kind: "handoff", reason: "unsure" });
  });

  it("answers with the model, grounded in the ticket and the notes, and cites web sources", async () => {
    const think = vi.fn(() => Promise.resolve("Try a fresh code from the link panel."));
    const research = vi.fn(() => Promise.resolve([{ title: "Linking", summary: "Codes expire after 10 minutes.", url: "https://example.test/link", source: "Wiki" }]));
    const decision = await decideTicketReply(input(), { search: () => Promise.resolve([match("link", 0.3)]), think, research });
    expect(decision).toEqual({ kind: "answer", content: "Try a fresh code from the link panel.\n-# Sources: Wiki · <https://example.test/link>" });
    const request = (think.mock.calls[0] as unknown as [{ system: string }])[0];
    expect(request.system).toContain("Can't link my account");
    expect(request.system).toContain("How to link: Do the link steps.");
    expect(request.system).toContain("Codes expire after 10 minutes.");
    expect(request.system).toContain("HANDOFF");
  });

  it("hands over when the model says it needs staff", async () => {
    await expect(decideTicketReply(input(), { search: () => Promise.resolve([]), think: () => Promise.resolve("HANDOFF") })).resolves.toEqual({ kind: "handoff", reason: "unsure" });
  });

  it("falls back to the rules when the model fails", async () => {
    const decision = await decideTicketReply(input(), { search: () => Promise.resolve([match("link", 0.9)]), think: () => Promise.resolve(null) });
    expect(decision).toMatchObject({ kind: "answer", usedEntryId: "link" });
  });
});
