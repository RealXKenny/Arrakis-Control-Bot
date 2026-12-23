import { ContainerBuilder, escapeMarkdown } from "discord.js";
import type { LevelProfile } from "../../../infrastructure/database/leveling/LevelRepository.js";
import { ACHIEVEMENTS, SECRET_ACHIEVEMENTS, type AchievementKind, type LevelAchievement } from "./achievements.js";
import { levelForXp } from "./levelProgress.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const CATEGORIES: readonly { kind: Exclude<AchievementKind, "secret">; title: string; unit: string }[] = [
  { kind: "message", title: "King of Spam", unit: "rewarded messages" },
  { kind: "voice", title: "Voice of the Sietch", unit: "rewarded voice minutes" },
  { kind: "level", title: "Path of the Kwisatz", unit: "community level" },
];

function achievementPanel(displayName: string, profile: LevelProfile, unlockedIds: readonly string[], secretFinders: ReadonlyMap<string, number> = new Map(), inGame: readonly { name: string; value: number; goal: number }[] = []): ContainerBuilder {
  const unlocked = new Set(unlockedIds);
  const values: Record<Exclude<AchievementKind, "secret">, number> = {
    message: profile.messageCount,
    voice: profile.voiceMinutes,
    level: levelForXp(profile.xp),
  };
  const name = escapeMarkdown(displayName.replace(/[\r\n]/g, " ").trim().slice(0, 80) || "Member");
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent(`## 🏆 ${name}'s Achievements`))
    .addTextDisplayComponents((text) => text.setContent(`${ACHIEVEMENTS.filter((achievement) => unlocked.has(achievement.id)).length} of ${ACHIEVEMENTS.length} unlocked`));

  for (const category of CATEGORIES) {
    const rows = ACHIEVEMENTS.filter((achievement) => achievement.kind === category.kind)
      .map((achievement) => achievementRow(achievement, values[category.kind], category.unit, unlocked.has(achievement.id)));
    card.addTextDisplayComponents((text) => text.setContent(`### ${category.title}\n${rows.join("\n")}`));
  }

  const secrets = SECRET_ACHIEVEMENTS.map((secret) => {
    if (unlocked.has(secret.id)) return `✅ **${secret.name}** · ${secret.description}`;
    const finders = secretFinders.get(secret.id) ?? 0;
    return `🔒 **???** · ${finders ? `Found by ${finders.toLocaleString()} ${finders === 1 ? "member" : "members"}` : "Not found by anyone yet"}`;
  });
  card.addTextDisplayComponents((text) => text.setContent(`### Secret achievements\n${secrets.join("\n")}`));

  if (inGame.length) {
    const rows = inGame.map((row) => `${row.value >= row.goal ? "✅" : "▫️"} **${escapeMarkdown(row.name)}** · ${row.value.toLocaleString()} / ${row.goal.toLocaleString()}`);
    card.addTextDisplayComponents((text) => text.setContent(`### In game\n${rows.join("\n")}`));
  }

  return card.addTextDisplayComponents((text) => text.setContent("-# Progress updates from rewarded activity. Unlocks are recorded when XP is awarded."));
}

function achievementRow(achievement: LevelAchievement, value: number, unit: string, unlocked: boolean): string {
  const progress = `${Math.min(value, achievement.threshold).toLocaleString()} / ${achievement.threshold.toLocaleString()} ${unit}`;
  return `${unlocked ? "✅" : "▫️"} **${achievement.tier}** · ${progress}${unlocked ? " · Unlocked" : ""}`;
}

export { achievementPanel };
