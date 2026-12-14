import { Collection, type Client, type Message, type MessageCreateOptions } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRulesMessages, ensureRulesPanel } from "../../../../src/modules/community/rules/rulesPanel.js";
import { APPEAL_WINDOW_DAYS, ENFORCEMENT_LADDER, SECTIONS, ZERO_TOLERANCE } from "../../../../src/modules/community/rules/rulesCatalog.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";
import { createPanelStorage } from "../../../helpers/panelStorage.js";

vi.mock("../../../../src/shared/discord/imageFactory.js", () => ({
  createPanelBanner: () => ({ attachment: Buffer.from("banner"), name: "community-rules.png" }),
}));
afterEach(() => vi.unstubAllEnvs());

const json = (cards: ReturnType<typeof buildRulesMessages>[number]) => cards.map((card) => card.toJSON());
const text = (messages: ReturnType<typeof buildRulesMessages>) => JSON.stringify(messages.map(json));

describe("rules panel", () => {
  it.each([undefined, "https://dashboard.example.com"])("keeps every message within Discord's limits (dashboard %s)", (dashboardUrl) => {
    const messages = buildRulesMessages(dashboardUrl);
    expect(messages).toHaveLength(3);
    for (const cards of messages) {
      // Leaves room for the Translate button the publisher adds.
      expect(countDisplayableText(json(cards))).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 100);
      expect(countComponents(json(cards))).toBeLessThan(DISCORD_LIMITS.componentCount);
    }
  });

  it("opens with the rules heading and marks every later message as a part", () => {
    const messages = buildRulesMessages();
    expect(JSON.stringify(json(messages[0]!))).toContain("CRIMSON SKIES RULES");
    expect(JSON.stringify(json(messages[1]!))).toContain("-# CRIMSON SKIES RULES PART 2");
    expect(JSON.stringify(json(messages[2]!))).toContain("-# CRIMSON SKIES RULES PART 3");
  });

  it("numbers every rule once, in order, so staff can cite them", () => {
    const all = text(buildRulesMessages());
    SECTIONS.forEach((section, index) => {
      expect(all).toContain(`${index + 1} · ${section.title}`);
      section.rules.forEach((_rule, ruleIndex) => expect(all.split(`**${index + 1}.${ruleIndex + 1}**`)).toHaveLength(2));
      expect(all).not.toContain(`**${index + 1}.${section.rules.length + 1}**`);
    });
  });

  it("shows the enforcement ladder, zero-tolerance list and appeal window from the catalog", () => {
    const all = text(buildRulesMessages());
    for (const step of ENFORCEMENT_LADDER) expect(all).toContain(step.label);
    for (const item of ZERO_TOLERANCE) expect(all).toContain(item);
    expect(all).toContain(`${APPEAL_WINDOW_DAYS} days`);
  });

  it("links the Terms of Service and Privacy Policy only with a safe dashboard address", () => {
    expect(text(buildRulesMessages("https://dashboard.example.com"))).toContain("https://dashboard.example.com/terms");
    expect(text(buildRulesMessages("http://dashboard.example.com"))).not.toContain("Privacy Policy");
    expect(text(buildRulesMessages())).not.toContain("Privacy Policy");
  });

  it("turns the old single rules message into part 1 and posts the other parts after it", async () => {
    const messages = new Collection<string, Message>();
    const edit = vi.fn().mockResolvedValue(undefined);
    const legacy = { id: "1", author: { id: "bot" }, components: [{ type: 17, components: [{ type: 10, content: "## Community rules" }] }], edit } as unknown as Message;
    messages.set("1", legacy);
    const send = vi.fn().mockImplementation((payload: MessageCreateOptions) => {
      const id = String(messages.size + 1);
      const message = { id, author: { id: "bot" }, components: payload.components ?? [], edit } as unknown as Message;
      messages.set(id, message);
      return Promise.resolve(message);
    });
    const fetch = vi.fn().mockImplementation((options: { message?: string }) => options.message
      ? messages.has(options.message) ? Promise.resolve(messages.get(options.message)) : Promise.reject({ code: 10008 })
      : Promise.resolve(messages));
    const channel = { id: "channel", isSendable: () => true, messages: { fetch }, send };
    const client = { user: { id: "bot" }, panelStorage: createPanelStorage(), channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;

    await ensureRulesPanel(client, "channel");

    expect(edit).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(messages.size).toBe(3);
  });
});
