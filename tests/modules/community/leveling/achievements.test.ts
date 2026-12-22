import { achievementPanel } from "../../../../src/modules/community/leveling/achievementPanel.js";
import { achievementsByIds } from "../../../../src/modules/community/leveling/achievements.js";
import { describe, expect, it } from "vitest";
import { ACHIEVEMENTS, eligibleAchievements, highestAchievementPerKind } from "../../../../src/modules/community/leveling/achievements.js";

describe("community level achievements", () => {
  it("unlocks message, voice, and level milestones from durable profile totals", () => {
    const eligible = eligibleAchievements({
      guildId: "guild",
      userId: "user",
      xp: 625_000,
      messageCount: 2_000,
      voiceMinutes: 1_200,
      lastAwardedAt: new Date(),
      rank: 1,
    });

    expect(eligible.filter((achievement) => achievement.kind !== "secret")).toHaveLength(9);
    expect(highestAchievementPerKind(eligible.filter((achievement) => achievement.kind !== "secret")).map((achievement) => achievement.id)).toEqual([
      "message-king-of-spam-gold",
      "voice-sietch-gold",
      "level-kwisatz-gold",
    ]);
  });

  it("does not unlock a milestone before its threshold", () => {
    const eligible = eligibleAchievements({ guildId: "guild", userId: "user", xp: 6_249, messageCount: 99, voiceMinutes: 59, lastAwardedAt: null, rank: null });
    expect(eligible).toEqual([]);
    expect(ACHIEVEMENTS.map((achievement) => achievement.id)).toHaveLength(new Set(ACHIEVEMENTS.map((achievement) => achievement.id)).size);
  });
});

describe("secret achievements (#127)", () => {
  const profile = (messageCount: number, voiceMinutes: number) => ({ guildId: "guild", userId: "user", xp: 0, messageCount, voiceMinutes, lastAwardedAt: null, rank: null });
  const secrets = (messageCount: number, voiceMinutes: number) => eligibleAchievements(profile(messageCount, voiceMinutes)).filter((a) => a.kind === "secret");

  it("finds each only when its condition is met, and announces every one", () => {
    expect(secrets(49, 600).map((a) => a.id)).toEqual(["secret-silent-watcher"]);
    expect(secrets(50, 600)).toEqual([]);
    expect(secrets(1_000, 9).map((a) => a.id)).toEqual(["secret-scribe"]);
    expect(secrets(500, 500).map((a) => a.id)).toEqual(["secret-balance"]);
    expect(highestAchievementPerKind(achievementsByIds(["secret-scribe", "secret-balance"]))).toHaveLength(2);
  });

  it("keeps an unfound secret hidden on the board", () => {
    const board = JSON.stringify(achievementPanel("Paul", profile(0, 0), ["secret-scribe"], new Map([["secret-balance", 2]])).toJSON());
    expect(board).toContain("Scribe of the Deep");
    expect(board).toContain("Found by 2 members");
    expect(board).not.toContain("Balance of the Desert");
    expect(board).not.toContain("Silent Watcher");
  });
});

