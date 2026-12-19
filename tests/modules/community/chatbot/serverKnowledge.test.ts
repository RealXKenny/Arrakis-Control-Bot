import { describe, expect, it } from "vitest";

import { ChatKnowledge } from "../../../../src/modules/community/chatbot/chatbotKnowledge.js";
import { duneAwakeningEntries } from "../../../../src/modules/community/chatbot/duneAwakeningKnowledge.js";
import { ruleEntries, serverKnowledgeKey, settingEntries } from "../../../../src/modules/community/chatbot/serverKnowledge.js";
import { BUILT_IN_RULE_BOOK, type RuleBookContent } from "../../../../src/modules/community/rules/rulesCatalog.js";

const book: RuleBookContent = {
  introduction: "Welcome",
  sections: [
    { title: "Respect and conduct", emoji: "🤝", summary: "Be decent to each other.", rules: ["No harassment, slurs or hate speech.", "Keep arguments out of global chat."] },
    { title: "Deep Desert PvP", emoji: "⚔️", rules: ["Combat logging during a fight is not allowed."] },
  ],
  enforcement: { steps: [{ label: "Warning", detail: "recorded with the rule number" }, { label: "Timeout", detail: "1 hour" }], zeroTolerance: ["Cheating or exploiting"], warningExpiryDays: 30 },
  closing: "Ride the sand",
};
const settings = {
  server: [
    { id: "harvest_multiplier", label: "Harvest multiplier", category: "Rates", value: "3", defaultValue: "1", changed: true },
    { id: "sandworm_enabled", label: "Sandworms", category: "World", value: "true", defaultValue: "true", changed: false },
  ],
  gameplay: null,
};

describe("server rules and settings for the chatbot (#83)", () => {
  it("quotes every rule word for word with its number", () => {
    const entries = ruleEntries(book);
    const rule = entries.find((entry) => entry.id === "rule:2.1")!;
    expect(rule.title).toBe("Rule 2.1: Deep Desert PvP");
    expect(rule.answer).toBe("> Combat logging during a fight is not allowed.\n-# Rule 2.1, from the server rules (section 2, Deep Desert PvP).");
    expect(entries.find((entry) => entry.id === "rule-section:1")!.answer).toBe("Be decent to each other.\n**1.1** No harassment, slurs or hate speech.\n**1.2** Keep arguments out of global chat.");
    expect(entries.find((entry) => entry.id === "rule:enforcement")!.answer).toContain("1. **Warning**: recorded with the rule number");
    expect(entries.find((entry) => entry.id === "rule:enforcement")!.answer).toContain("Warnings expire after 30 days.");
    expect(entries.find((entry) => entry.id === "rule:zero-tolerance")!.answer).toBe("• Cheating or exploiting");
    expect(ruleEntries(BUILT_IN_RULE_BOOK).length).toBeGreaterThan(BUILT_IN_RULE_BOOK.sections.length);
  });

  it("gives live settings with the official default when changed", () => {
    const entries = settingEntries(settings);
    expect(entries.find((entry) => entry.id === "setting:harvest_multiplier")!.answer).toBe("**Harvest multiplier**: 3 (official default 1)\n-# Live server setting (Rates).");
    expect(entries.find((entry) => entry.id === "setting:sandworm_enabled")!.answer).toContain("**Sandworms**: true\n");
    expect(entries.find((entry) => entry.id.startsWith("setting-category:Rates"))!.answer).toBe("Changed from the official defaults:\n• **Harvest multiplier**: 3 (official default 1)");
    expect(settingEntries(null)).toEqual([]);
  });

  it("answers questions about this server from its own rules and settings before game knowledge", () => {
    const knowledge = new ChatKnowledge([...ruleEntries(book), ...settingEntries(settings), ...duneAwakeningEntries()]);
    expect(knowledge.search("is combat logging allowed in pvp?")[0]!.entry.id).toBe("rule:2.1");
    expect(knowledge.search("what is the harvest multiplier")[0]!.entry.id).toBe("setting:harvest_multiplier");
    expect(knowledge.search("what happens if I get a warning")[0]!.entry.id).toBe("rule:enforcement");
    expect(knowledge.search("what are the respect and conduct rules")[0]!.entry.id).toMatch(/^rule/);
    // Asking a rule's title exactly always returns that rule.
    expect(knowledge.search("Rule 1.2: Respect and conduct")[0]).toMatchObject({ score: 1, entry: { id: "rule:1.2" } });
  });

  it("changes its key whenever the rule book revision or a setting changes", () => {
    const base = serverKnowledgeKey(book, 4, settings);
    expect(serverKnowledgeKey(book, 4, settings)).toBe(base);
    expect(serverKnowledgeKey(book, 5, settings)).not.toBe(base);
    expect(serverKnowledgeKey(book, 4, { ...settings, server: [{ ...settings.server[0]!, value: "4" }, settings.server[1]!] })).not.toBe(base);
    expect(serverKnowledgeKey(null, null, null)).toBe("none#none");
  });
});
