import { describe, expect, it } from "vitest";
import { buildFaqMessages, buildFaqPanel } from "../../../../src/modules/community/faq/faqPanel.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

/** Room each post keeps for the shared Translate button row. */
const TRANSLATE_ROW_COMPONENTS = 2;

describe("FAQ panel", () => {
  it("splits into three posts that each stay within Discord component and text limits", () => {
    const messages = buildFaqMessages({ serverSettingsChannelId: "100000000000000001", tradeRatesChannelId: "100000000000000002" });
    expect(messages).toHaveLength(3);
    for (const message of messages) {
      const json = message.map((component) => component.toJSON());
      expect(countComponents(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount - TRANSLATE_ROW_COMPONENTS);
      expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    }
    const [first, second, third] = messages.map((message) => JSON.stringify(message.map((component) => component.toJSON())));
    expect(first).toContain("CRIMSON SKIES FAQ");
    expect(second).toContain("CRIMSON SKIES FAQ PART 2");
    expect(third).toContain("CRIMSON SKIES FAQ PART 3");
  });

  it("links the configured server settings and trade rates channels", () => {
    const text = JSON.stringify(buildFaqPanel({ serverSettingsChannelId: "100000000000000001", tradeRatesChannelId: "100000000000000002" }).map((component) => component.toJSON()));
    expect(text).toContain("<#100000000000000001>");
    expect(text).toContain("<#100000000000000002>");
    const fallback = JSON.stringify(buildFaqPanel().map((component) => component.toJSON()));
    expect(fallback).toContain("the server settings channel");
  });

  it("covers the features added since the first FAQ", () => {
    const text = JSON.stringify(buildFaqPanel().map((component) => component.toJSON()));
    for (const topic of ["/bank", "/bounty", "/market-history", "/leaderboard", "/level rank", "Report a Player", "Translate", "4:00 AM Eastern time", "Tuesday reboot"]) {
      expect(text, topic).toContain(topic);
    }
  });
});
