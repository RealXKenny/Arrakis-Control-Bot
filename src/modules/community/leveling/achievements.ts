import type { LevelProfile } from "../../../infrastructure/database/leveling/LevelRepository.js";
import { levelForXp } from "./levelProgress.js";

type AchievementKind = "level" | "message" | "voice" | "secret";
type AchievementTier = "Bronze" | "Silver" | "Gold" | "Secret";

interface LevelAchievement {
  id: string;
  kind: AchievementKind;
  name: string;
  tier: AchievementTier;
  threshold: number;
  description: string;
}

const ACHIEVEMENTS: readonly LevelAchievement[] = [
  { id: "message-king-of-spam-bronze", kind: "message", name: "King of Spam", tier: "Bronze", threshold: 100, description: "100 rewarded messages crossed the dunes." },
  { id: "message-king-of-spam-silver", kind: "message", name: "King of Spam", tier: "Silver", threshold: 500, description: "500 rewarded messages carried through the sietch." },
  { id: "message-king-of-spam-gold", kind: "message", name: "King of Spam", tier: "Gold", threshold: 2_000, description: "2,000 rewarded messages made the desert echo." },
  { id: "voice-sietch-bronze", kind: "voice", name: "Voice of the Sietch", tier: "Bronze", threshold: 60, description: "One rewarded hour spent in voice." },
  { id: "voice-sietch-silver", kind: "voice", name: "Voice of the Sietch", tier: "Silver", threshold: 300, description: "Five rewarded hours spent in voice." },
  { id: "voice-sietch-gold", kind: "voice", name: "Voice of the Sietch", tier: "Gold", threshold: 1_200, description: "Twenty rewarded hours spent in voice." },
  { id: "level-kwisatz-bronze", kind: "level", name: "Path of the Kwisatz", tier: "Bronze", threshold: 5, description: "Reached community level 5." },
  { id: "level-kwisatz-silver", kind: "level", name: "Path of the Kwisatz", tier: "Silver", threshold: 25, description: "Reached community level 25." },
  { id: "level-kwisatz-gold", kind: "level", name: "Path of the Kwisatz", tier: "Gold", threshold: 50, description: "Reached community level 50." },
] as const;

/** Hidden achievements (#127): the board shows `???` until the member finds one. They pay no reward. */
const SECRET_ACHIEVEMENTS: readonly (LevelAchievement & { found: (value: Record<"level" | "message" | "voice", number>) => boolean })[] = [
  { id: "secret-silent-watcher", kind: "secret", name: "Silent Watcher", tier: "Secret", threshold: 600, description: "Ten hours in voice with fewer than 50 messages.", found: (v) => v.voice >= 600 && v.message < 50 },
  { id: "secret-scribe", kind: "secret", name: "Scribe of the Deep", tier: "Secret", threshold: 1_000, description: "1,000 messages with less than ten minutes in voice.", found: (v) => v.message >= 1_000 && v.voice < 10 },
  { id: "secret-balance", kind: "secret", name: "Balance of the Desert", tier: "Secret", threshold: 500, description: "500 messages and 500 voice minutes.", found: (v) => v.message >= 500 && v.voice >= 500 },
  { id: "secret-lisan", kind: "secret", name: "Lisan al-Gaib", tier: "Secret", threshold: 75, description: "Reached community level 75.", found: (v) => v.level >= 75 },
];

function eligibleAchievements(profile: LevelProfile): LevelAchievement[] {
  const values = {
    level: levelForXp(profile.xp),
    message: profile.messageCount,
    voice: profile.voiceMinutes,
  };
  return [
    ...ACHIEVEMENTS.filter((achievement) => values[achievement.kind as keyof typeof values] >= achievement.threshold),
    ...SECRET_ACHIEVEMENTS.filter((achievement) => achievement.found(values)),
  ];
}

function achievementsByIds(ids: readonly string[]): LevelAchievement[] {
  const claimed = new Set(ids);
  return [...ACHIEVEMENTS, ...SECRET_ACHIEVEMENTS].filter((achievement) => claimed.has(achievement.id));
}

function highestAchievementPerKind(achievements: readonly LevelAchievement[]): LevelAchievement[] {
  // Tiers of one track collapse to the highest; every secret is its own find.
  const highest = new Map<string, LevelAchievement>();
  for (const achievement of achievements) {
    const key = achievement.kind === "secret" ? achievement.id : achievement.kind;
    const current = highest.get(key);
    if (!current || achievement.threshold > current.threshold) highest.set(key, achievement);
  }
  return [...highest.values()];
}

function achievementProgressLabel(achievement: LevelAchievement): string {
  if (achievement.kind === "secret") return "SECRET FOUND";
  if (achievement.kind === "message") return `${achievement.threshold.toLocaleString()} REWARDED MESSAGES`;
  if (achievement.kind === "voice") return `${achievement.threshold.toLocaleString()} REWARDED VOICE MINUTES`;
  return `COMMUNITY LEVEL ${achievement.threshold}`;
}

export { ACHIEVEMENTS, SECRET_ACHIEVEMENTS, achievementProgressLabel, achievementsByIds, eligibleAchievements, highestAchievementPerKind };
export type { AchievementKind, LevelAchievement };
