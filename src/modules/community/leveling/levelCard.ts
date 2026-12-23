import path from "node:path";
import { AttachmentBuilder, type User } from "discord.js";
import { createCanvas, loadImage, type CanvasRenderingContext2D, type Image } from "canvas";
import { cachedAvatar } from "./avatarCache.js";
import type { LevelProfile } from "../../../infrastructure/database/leveling/LevelRepository.js";
import { canvasDisplayName } from "../../../shared/discord/canvasText.js";
import { levelForXp, xpForLevel } from "./levelProgress.js";
import { encodePng } from "../../../shared/discord/canvasEncoding.js";
import { CARD_THEMES, type CardTheme } from "./cardThemes.js";
import { nextRoleTier, roleTierForLevel } from "./levelRoles.js";
import { roundedRect, setFittedFont } from "../../../shared/discord/canvasDrawing.js";
import { canvasFont } from "../../../shared/discord/canvasFonts.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { imageText, type ImageText } from "../../../shared/discord/imageText.js";

const LEVEL_CARD_FILENAME = "arrakis-community-level.png";
const LEVEL_CARD_BACKGROUND = path.resolve(process.cwd(), "data", "images", "community-level-background.png");
const CARD_WIDTH = 1_200;
const CARD_HEIGHT = 400;
const AVATAR_CENTER_X = 201;
const AVATAR_CENTER_Y = 179;
const AVATAR_RADIUS = 109;
const AVATAR_RING_RADIUS = 111;

let backgroundPromise: Promise<Image> | undefined;

interface LevelCardOptions {
  user: User;
  displayName: string;
  profile: LevelProfile;
  multiplier?: number;
  /** The reader's language for headings and numbers (#63); English when left out. */
  language?: BotLanguage;
  theme?: CardTheme;
}

async function createLevelRankCard({ user, displayName, profile, multiplier = 1, language = "en", theme = "arrakis" }: LevelCardOptions): Promise<AttachmentBuilder> {
  const t = imageText(language);
  const safeDisplayName = canvasDisplayName(displayName, user.username);
  const canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
  const context = canvas.getContext("2d");
  const background = await loadLevelBackground();

  context.drawImage(background, 0, 0, CARD_WIDTH, CARD_HEIGHT);
  drawAtmosphere(context);
  await drawAvatar(context, user, safeDisplayName, t.language, CARD_THEMES[theme].soft);
  drawProfile(context, t, safeDisplayName, profile, multiplier, CARD_THEMES[theme]);

  return new AttachmentBuilder(await encodePng(canvas), {
    name: LEVEL_CARD_FILENAME,
    description: `${safeDisplayName}'s community level card`,
  });
}

function loadLevelBackground(): Promise<Image> {
  // Dev note: Cache the desert; rendering Arrakis from scratch for every command is hard on the spice budget.
  backgroundPromise ??= loadImage(LEVEL_CARD_BACKGROUND);
  return backgroundPromise;
}

function drawAtmosphere(context: CanvasRenderingContext2D): void {
  const shade = context.createLinearGradient(0, 0, CARD_WIDTH, 0);
  shade.addColorStop(0, "rgba(8, 10, 20, 0.18)");
  shade.addColorStop(0.3, "rgba(8, 10, 20, 0.38)");
  shade.addColorStop(1, "rgba(8, 10, 20, 0.74)");
  context.fillStyle = shade;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  roundedRect(context, 318, 32, 840, 336, 24);
  context.fillStyle = "rgba(10, 13, 28, 0.68)";
  context.fill();
  context.strokeStyle = "rgba(199, 205, 255, 0.28)";
  context.lineWidth = 2;
  context.stroke();
}

async function drawAvatar(context: CanvasRenderingContext2D, user: User, displayName: string, language: BotLanguage, ring: string): Promise<void> {
  try {
    const avatar = await cachedAvatar(user.displayAvatarURL({ extension: "png", size: 256 }));
    context.save();
    context.beginPath();
    context.arc(AVATAR_CENTER_X, AVATAR_CENTER_Y, AVATAR_RADIUS, 0, Math.PI * 2);
    context.clip();
    context.drawImage(avatar, AVATAR_CENTER_X - AVATAR_RADIUS, AVATAR_CENTER_Y - AVATAR_RADIUS, AVATAR_RADIUS * 2, AVATAR_RADIUS * 2);
    context.restore();
  } catch {
    drawAvatarFallback(context, displayName, AVATAR_CENTER_X, AVATAR_CENTER_Y, AVATAR_RADIUS, language);
  }

  // Dev note: This circle follows the background's solar halo; even profile pictures need proper orbital alignment.
  context.beginPath();
  context.arc(AVATAR_CENTER_X, AVATAR_CENTER_Y, AVATAR_RING_RADIUS, 0, Math.PI * 2);
  context.strokeStyle = ring;
  context.lineWidth = 4;
  context.stroke();
}

function drawAvatarFallback(context: CanvasRenderingContext2D, displayName: string, x: number, y: number, radius: number, language: BotLanguage): void {
  const gradient = context.createLinearGradient(x - radius, y - radius, x + radius, y + radius);
  gradient.addColorStop(0, "#3a44a0");
  gradient.addColorStop(1, "#0b0e1c");
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = gradient;
  context.fill();
  context.fillStyle = "#e4e7ff";
  context.font = canvasFont("bold 58px", language);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(initials(displayName), x, y + 3);
  context.textAlign = "start";
  context.textBaseline = "alphabetic";
}

function drawProfile(context: CanvasRenderingContext2D, t: ImageText, displayName: string, profile: LevelProfile, multiplier: number, theme: (typeof CARD_THEMES)[CardTheme]): void {
  const language = t.language;
  const level = levelForXp(profile.xp);
  const tier = roleTierForLevel(level);
  const nextTier = nextRoleTier(level);
  const floor = xpForLevel(level);
  const ceiling = xpForLevel(level + 1);
  const earned = profile.xp - floor;
  const required = Math.max(1, ceiling - floor);
  const progress = Math.min(1, earned / required);

  context.fillStyle = theme.accent;
  context.font = canvasFont("bold 18px", language);
  context.fillText(`ARRAKIS CONTROL  •  ${t.caps("Community level")}`, 356, 72);

  context.fillStyle = "#ffffff";
  setFittedFont(context, displayName, 48, 28, 760, "bold", language);
  context.fillText(displayName, 352, 126);

  drawStat(context, language, 352, 150, 210, t.caps("Level"), String(level));
  drawStat(context, language, 578, 150, 210, t.caps("Server rank"), profile.rank ? `#${profile.rank}` : t.caps("Unranked"));
  drawStat(context, language, 804, 150, 310, t.caps("Total XP"), t.number(profile.xp));

  context.fillStyle = theme.soft;
  context.font = canvasFont("bold 18px", language);
  context.fillText(t.caps("Progress to next level"), 352, 282);
  context.textAlign = "right";
  context.fillStyle = theme.accent;
  context.fillText(`${t.number(earned)} / ${t.number(required)} XP`, 1_114, 282);
  context.textAlign = "start";

  roundedRect(context, 352, 298, 762, 22, 11);
  context.fillStyle = "rgba(255, 255, 255, 0.12)";
  context.fill();
  if (progress > 0) {
    roundedRect(context, 352, 298, Math.max(22, 762 * progress), 22, 11);
    const progressGradient = context.createLinearGradient(352, 0, 1_114, 0);
    progressGradient.addColorStop(0, theme.deep);
    progressGradient.addColorStop(0.55, theme.accent);
    progressGradient.addColorStop(1, theme.soft);
    context.fillStyle = progressGradient;
    context.fill();
  }

  context.fillStyle = "rgba(199, 205, 255, 0.82)";
  context.font = canvasFont("16px", language);
  const activity = `${formatCount(t, profile.messageCount, "message")}  •  ${formatCount(t, profile.voiceMinutes, "voice minute")}  •  ${multiplier}× XP`;
  context.fillText(activity, 352, 348);
  context.textAlign = "right";
  context.font = canvasFont("italic 16px", language);
  context.fillText(tier ? t.caps(tier.name) : nextTier ? t.caps(`Next role: ${nextTier.name}`) : t.caps("Keep climbing"), 1_114, 348);
  context.textAlign = "start";
}

function drawStat(context: CanvasRenderingContext2D, language: BotLanguage, x: number, y: number, width: number, label: string, value: string): void {
  roundedRect(context, x, y, width, 92, 14);
  context.fillStyle = "rgba(91, 108, 255, 0.12)";
  context.fill();
  context.strokeStyle = "rgba(143, 155, 255, 0.28)";
  context.lineWidth = 1;
  context.stroke();
  context.fillStyle = "#98a2c8";
  context.font = canvasFont("bold 14px", language);
  context.fillText(label, x + 18, y + 28);
  context.fillStyle = "#e4e7ff";
  setFittedFont(context, value, 32, 20, width - 36, "bold", language);
  context.fillText(value, x + 18, y + 68);
}

function initials(value: string): string {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts.slice(0, 2).map((part) => Array.from(part)[0]).join("") : Array.from(value).slice(0, 2).join("")).toUpperCase() || "AC";
}

/**
 * "1 message" or "12 messages" with the language's digits. The unit is its own catalog row ("message", "messages"),
 * not a "{0} messages" template, which would also rewrite unrelated reply lines that end in "messages".
 */
function formatCount(t: ImageText, value: number, singular: string): string {
  return `${t.number(value)} ${t.text(value === 1 ? singular : `${singular}s`)}`;
}

export { LEVEL_CARD_FILENAME, createLevelRankCard };
