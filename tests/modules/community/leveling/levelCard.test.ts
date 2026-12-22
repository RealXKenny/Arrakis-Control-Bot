import { cardTheme } from "../../../../src/modules/community/leveling/cardThemes.js";
import type { User } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { LEVEL_LEADERBOARD_FILENAME, createLevelLeaderboardCard } from "../../../../src/modules/community/leveling/leaderboardCard.js";
import { LEVEL_CARD_FILENAME, createLevelRankCard } from "../../../../src/modules/community/leveling/levelCard.js";
import { ACHIEVEMENTS } from "../../../../src/modules/community/leveling/achievements.js";
import { ACHIEVEMENT_CARD_FILENAMES, LEVEL_UP_CARD_FILENAME, createAchievementCard, createLevelUpCard } from "../../../../src/modules/community/leveling/announcementCards.js";

describe("community level image card", () => {
  it("renders a bounded PNG and falls back safely when the avatar is unavailable", async () => {
    const user = { displayAvatarURL: () => "invalid-avatar" } as unknown as User;
    const card = await createLevelRankCard({
      user,
      displayName: "Paul Atreides",
      profile: { guildId: "guild", userId: "user", xp: 2_735, messageCount: 182, voiceMinutes: 64, lastAwardedAt: new Date(), rank: 3 },
    });
    const image = card.attachment;

    expect(card.name).toBe(LEVEL_CARD_FILENAME);
    expect(Buffer.isBuffer(image)).toBe(true);
    expect((image as Buffer).subarray(1, 4).toString()).toBe("PNG");
    expect((image as Buffer).byteLength).toBeLessThan(10 * 1024 * 1024);
  });

  it("renders a themed leaderboard image with avatar fallbacks", async () => {
    const card = await createLevelLeaderboardCard(Array.from({ length: 10 }, (_, index) => ({
      user: { displayAvatarURL: () => "invalid-avatar" } as unknown as User,
      displayName: `Traveler ${index + 1}`,
      profile: {
        guildId: "guild",
        userId: String(index + 1),
        xp: (10 - index) * 10_000,
        messageCount: 100 - index,
        voiceMinutes: index,
        lastAwardedAt: new Date(),
        rank: index + 1,
      },
    })));
    const image = card.attachment;

    expect(card.name).toBe(LEVEL_LEADERBOARD_FILENAME);
    expect(Buffer.isBuffer(image)).toBe(true);
    expect((image as Buffer).subarray(1, 4).toString()).toBe("PNG");
    expect((image as Buffer).byteLength).toBeLessThan(10 * 1024 * 1024);
  });

  it("renders a dedicated level-up image and a distinct image for every achievement type", async () => {
    const user = { username: "Paul", displayAvatarURL: () => "invalid-avatar" } as unknown as User;
    const profile = { guildId: "guild", userId: "user", xp: 6_250, messageCount: 100, voiceMinutes: 60, lastAwardedAt: new Date(), rank: 1 };
    const levelUp = await createLevelUpCard({ user, displayName: "Paul Atreides", profile, level: 5 });
    expect(levelUp.name).toBe(LEVEL_UP_CARD_FILENAME);

    for (const kind of ["message", "voice", "level"] as const) {
      const achievement = ACHIEVEMENTS.find((candidate) => candidate.kind === kind)!;
      const card = await createAchievementCard({ user, displayName: "Paul Atreides", achievement });
      expect(card.name).toBe(ACHIEVEMENT_CARD_FILENAMES[kind]);
      expect(Buffer.isBuffer(card.attachment)).toBe(true);
      expect((card.attachment as Buffer).subarray(1, 4).toString()).toBe("PNG");
    }
  });

  it("uses a canvas-safe display name for styled Unicode usernames", async () => {
    const user = { username: "fallback", displayAvatarURL: () => "invalid-avatar" } as unknown as User;
    const profile = { guildId: "guild", userId: "user", xp: 2_250, messageCount: 10, voiceMinutes: 2, lastAwardedAt: new Date(), rank: 2 };
    const card = await createLevelUpCard({ user, displayName: "𝓔𝓜𝓢𝓖𝓐𝓜𝓔𝓡𝓓𝓤𝓓𝓔", profile, level: 3 });

    expect(card.description).toContain("EMSGAMERDUDE");
    expect(card.description).not.toContain("𝓔");
  });
});

describe("translated level images (#63)", () => {
  async function drawnText(draw: () => Promise<unknown>): Promise<string[]> {
    const { CanvasRenderingContext2D } = await import("canvas");
    const texts: string[] = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    const spy = vi.spyOn(CanvasRenderingContext2D.prototype, "fillText").mockImplementation(function (this: InstanceType<typeof CanvasRenderingContext2D>, text: string, x: number, y: number, maxWidth?: number) {
      texts.push(text);
      return original.call(this, text, x, y, maxWidth);
    });
    try {
      await draw();
    } finally {
      spy.mockRestore();
    }
    return texts;
  }

  const user = { username: "Paul", displayAvatarURL: () => "invalid-avatar" } as unknown as User;
  const profile = { guildId: "guild", userId: "user", xp: 2_735, messageCount: 1, voiceMinutes: 1_264, lastAwardedAt: new Date(), rank: null };

  it("draws the rank card headings in the reader's language", async () => {
    const japanese = await drawnText(() => createLevelRankCard({ user, displayName: "パウル", profile, language: "ja" }));
    expect(japanese).toEqual(expect.arrayContaining(["ARRAKIS CONTROL  •  コミュニティレベル", "レベル", "サーバー順位", "ランク外", "合計 XP", "次のレベルまでの進捗"]));
    expect(japanese.some((text) => text.startsWith("1 メッセージ  •  1,264 分のボイス"))).toBe(true);

    const german = await drawnText(() => createLevelRankCard({ user, displayName: "Paul", profile, language: "de" }));
    expect(german).toEqual(expect.arrayContaining(["SERVERRANG", "OHNE RANG", "GESAMT-EP"]));
    expect(german.some((text) => text.startsWith("1 Nachricht  •  1.264 Sprachminuten"))).toBe(true);
  });

  it("stays English by default", async () => {
    const english = await drawnText(() => createLevelRankCard({ user, displayName: "Paul", profile }));
    expect(english).toEqual(expect.arrayContaining(["ARRAKIS CONTROL  •  COMMUNITY LEVEL", "SERVER RANK", "UNRANKED", "PROGRESS TO NEXT LEVEL"]));
    expect(english.some((text) => text.startsWith("1 message  •  1,264 voice minutes"))).toBe(true);
  });

  it("draws the leaderboard headings and empty state in the reader's language", async () => {
    const korean = await drawnText(() => createLevelLeaderboardCard([], "ko"));
    expect(korean).toEqual(expect.arrayContaining(["서버 순위표", "순위", "멤버", "등급", "레벨", "총 XP", "아직 순위에 오른 멤버가 없습니다", "계속 올라가세요"]));

    const chinese = await drawnText(() => createLevelLeaderboardCard([{ user: null, displayName: "沙虫", profile: { ...profile, rank: 1, xp: 12_345 } }], "zh-CN"));
    expect(chinese).toEqual(expect.arrayContaining(["服务器排行榜", "12,345", "沙虫"]));
  });
});

describe("rank card colors (#126)", () => {
  it("falls back to the default for unknown or missing values", () => {
    expect(cardTheme("spice")).toBe("spice");
    expect(cardTheme("toString")).toBe("arrakis");
    expect(cardTheme(null)).toBe("arrakis");
  });
});

