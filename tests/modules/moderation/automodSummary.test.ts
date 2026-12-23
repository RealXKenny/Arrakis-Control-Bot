import { describe, expect, it } from "vitest";

import { buildAutoModSummary, type AutoModHit } from "../../../src/modules/moderation/automod/automodSummary.js";

const hit = (action: AutoModHit["action"], rule: string, userId: string): AutoModHit => ({ action, rule, userId, channelId: "5" });

describe("weekly AutoMod summary (#199)", () => {
  it("counts actions, rules, channels and repeat members without message text", () => {
    const text = buildAutoModSummary([hit("blocked", "No invites", "1"), hit("blocked", "No invites", "1"), hit("flagged", "Slurs", "2")], false);
    expect(text).toContain("**2** blocked · **1** flagged");
    expect(text).toContain("- No invites: 2");
    expect(text).toContain("- <#5>: 3");
    expect(text).toContain("- <@1>: 2");
    expect(text).not.toContain("<@2>");
  });

  it("says when the week was quiet or too busy to read completely", () => {
    expect(buildAutoModSummary([], false)).toContain("caught nothing");
    expect(buildAutoModSummary([hit("blocked", "Spam", "1")], true)).toContain("At least **1** blocked");
  });
});
