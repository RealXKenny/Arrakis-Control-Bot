import { describe, expect, it } from "vitest";

import { containsText } from "../../../src/shared/discord/containsText.js";
import { plainMarks } from "../../../src/shared/discord/duneEmoji.js";
import { allMembers } from "../../../src/shared/discord/allMembers.js";

describe("recognizing a posted panel", () => {
  it("matches a heading whose emoji was swapped for the bot's own", () => {
    const posted = [{ components: [{ content: "# <:dune_chart:123456789012345678> TRADE RATES" }] }];
    expect(containsText(posted, "# 📊 TRADE RATES")).toBe(true);
    expect(containsText(posted, "# 📊 SERVER SETTINGS")).toBe(false);
    expect(plainMarks("## <:dune_blades:123456789012345678> PvP Leaderboard")).toBe(plainMarks("## ⚔️ PvP Leaderboard"));
  });

  it("shares one member request between callers, and asks again after a failure", async () => {
    let calls = 0;
    const guild = { members: { fetch: () => (++calls === 1 ? Promise.reject(new Error("rate limited")) : Promise.resolve(new Map())) } };
    await expect(allMembers(guild as never)).rejects.toThrow("rate limited");
    await Promise.all([allMembers(guild as never), allMembers(guild as never)]);
    expect(calls).toBe(2);
  });
});
