import fs from "node:fs";
import path from "node:path";
import { AttachmentBuilder } from "discord.js";
import { RenderCache } from "./canvasEncoding.js";
import { createCanvas, Image, type CanvasRenderingContext2D } from "canvas";
import { roundedRect, setFittedFont } from "./canvasDrawing.js";
import { canvasFont } from "./canvasFonts.js";

type PanelArtworkKey = "achievements" | "advent" | "backups" | "base-import" | "blueprint" | "bot-control" | "bot-info" | "chat" | "faq" | "giveaway" | "goodbye" | "hall-of-fame" | "help" | "honeypot" | "leaderboard-builders" | "leaderboard-dungeons" | "leaderboard-ice" | "leaderboard-playtime" | "leaderboard-pvp" | "leaderboard-solaris" | "lfg" | "lyrics" | "market" | "member" | "moderation" | "music" | "now-playing" | "ping" | "player-admin" | "player-link" | "players" | "profile" | "reboot" | "release" | "restore" | "roadmap" | "roles" | "rules" | "server-control" | "server-info" | "server-settings" | "server-status" | "services" | "staff-application" | "storm" | "storm-watch" | "support" | "temporary" | "ticket-archive" | "tickets" | "trade-rates" | "updates" | "verification" | "voice" | "voice-room" | "vps" | "welcome" | "wipe";

const PANEL_ARTWORK: Readonly<Record<PanelArtworkKey, string>> = Object.freeze({
  achievements: "panel-achievements.png",
  advent: "panel-advent.png",
  backups: "panel-backups.png",
  "base-import": "panel-base-import.png",
  blueprint: "panel-blueprint.png",
  "bot-control": "panel-bot-control.png",
  "bot-info": "panel-bot-info.png",
  chat: "panel-chat.png",
  faq: "panel-faq.png",
  giveaway: "panel-giveaway.png",
  goodbye: "panel-goodbye.png",
  "hall-of-fame": "panel-hall-of-fame.png",
  help: "panel-help.png",
  honeypot: "panel-honeypot.png",
  "leaderboard-builders": "panel-leaderboard-builders.png",
  "leaderboard-dungeons": "panel-leaderboard-dungeons.png",
  "leaderboard-ice": "panel-leaderboard-ice.png",
  "leaderboard-playtime": "panel-leaderboard-playtime.png",
  "leaderboard-pvp": "panel-leaderboard-pvp.png",
  "leaderboard-solaris": "panel-leaderboard-solaris.png",
  lfg: "panel-lfg.png",
  lyrics: "panel-lyrics.png",
  market: "panel-market.png",
  member: "panel-member.png",
  moderation: "panel-moderation.png",
  music: "panel-music.png",
  "now-playing": "panel-now-playing.png",
  ping: "panel-ping.png",
  "player-admin": "panel-player-admin.png",
  "player-link": "panel-player-link.png",
  players: "panel-players.png",
  profile: "panel-profile.png",
  reboot: "panel-reboot.png",
  release: "panel-release.png",
  restore: "panel-restore.png",
  roadmap: "panel-roadmap.png",
  roles: "panel-roles.png",
  rules: "panel-rules.png",
  "server-control": "panel-server-control.png",
  "server-info": "panel-server-info.png",
  "server-settings": "panel-server-settings.png",
  "server-status": "panel-server-status.png",
  services: "panel-services.png",
  "staff-application": "panel-staff-application.png",
  storm: "panel-storm.png",
  "storm-watch": "panel-storm-watch.png",
  support: "panel-support.png",
  temporary: "panel-temporary.png",
  "ticket-archive": "panel-ticket-archive.png",
  tickets: "panel-tickets.png",
  "trade-rates": "panel-trade-rates.png",
  updates: "panel-updates.png",
  verification: "panel-verification.png",
  voice: "panel-voice.png",
  "voice-room": "panel-voice-room.png",
  vps: "panel-vps.png",
  welcome: "panel-welcome.png",
  wipe: "panel-wipe.png",
});
const artworkCache = new Map<PanelArtworkKey, Image>();
const PANEL_ARTWORK_KEYS = Object.freeze(Object.keys(PANEL_ARTWORK) as PanelArtworkKey[]);

interface PanelBannerOptions {
  artwork: PanelArtworkKey;
  filename: string;
  title: string;
  subtitle?: string;
  detail?: string;
}

interface TicketSupportBannerOptions {
  filename: string;
  categories: readonly string[];
}

function drawPanelBanner(context: CanvasRenderingContext2D, width: number, height: number, { artwork, title, subtitle, detail }: Omit<PanelBannerOptions, "filename">): void {
  drawImageCover(context, panelArtwork(artwork), width, height);
  const shade = context.createLinearGradient(0, 0, width, 0);
  shade.addColorStop(0, "rgba(8, 10, 20, 0.78)");
  shade.addColorStop(0.5, "rgba(8, 10, 20, 0.5)");
  shade.addColorStop(1, "rgba(8, 10, 20, 0)");
  context.fillStyle = shade;
  context.fillRect(0, 0, width, height);

  context.fillStyle = "#8f9bff";
  // Dev note: The text block spans 170px, so these offsets keep it centred on the 400px banner.
  context.fillRect(64, 115, 56, 5);

  context.fillStyle = "#ffffff";
  setFittedFont(context, title, 54, 30, 650, "bold");
  context.fillText(title, 64, 189);

  context.fillStyle = "#c7cdff";
  const subtitleText = subtitle ?? "Arrakis Control";
  setFittedFont(context, subtitleText, 26, 18, 650, "normal");
  context.fillText(subtitleText, 66, 237);

  context.fillStyle = "#98a2c8";
  const detailText = detail ?? "Community toolkit";
  setFittedFont(context, detailText, 22, 16, 650, "normal");
  context.fillText(detailText, 66, 285);
}

// Panel banners depend only on their text and artwork, so panel refreshes reuse the PNG.
const bannerCache = new RenderCache(32);

function createPanelBanner({ artwork, filename, title, subtitle, detail }: PanelBannerOptions): AttachmentBuilder {
  const png = bannerCache.getOrRender(JSON.stringify(["panel", artwork, title, subtitle ?? null, detail ?? null]), () => {
    const canvas = createCanvas(1200, 400);
    drawPanelBanner(canvas.getContext("2d"), 1200, 400, { artwork, title, subtitle, detail });
    return canvas.toBuffer("image/png");
  });

  return new AttachmentBuilder(png, { name: filename })
    .setDescription(`${title} — ${subtitle ?? "Arrakis Control"}. ${detail ?? "Community toolkit"}.`);
}

function createTicketSupportBanner({ filename, categories }: TicketSupportBannerOptions): AttachmentBuilder {
  const png = bannerCache.getOrRender(JSON.stringify(["tickets", categories]), () => renderTicketSupportBanner(categories));
  return new AttachmentBuilder(png, { name: filename })
    .setDescription("Arrakis Control support desk and available ticket categories.");
}

function renderTicketSupportBanner(categories: readonly string[]): Buffer {
  const width = 1400;
  const height = 560;
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  drawImageCover(context, panelArtwork("tickets"), width, height);

  context.fillStyle = "rgba(8, 10, 20, 0.6)";
  context.fillRect(0, 0, 760, height);
  context.fillStyle = "#8f9bff";
  context.fillRect(70, 66, 72, 5);

  context.fillStyle = "#8f9bff";
  context.font = canvasFont("bold 20px");
  context.fillText("ARRAKIS CONTROL", 70, 112);

  context.fillStyle = "#ffffff";
  context.font = canvasFont("bold 64px");
  context.fillText("Support Desk", 66, 190);

  context.fillStyle = "#c7cdff";
  context.font = canvasFont("26px");
  context.fillText("Private help from the staff team", 70, 238);

  context.strokeStyle = "rgba(143, 155, 255, 0.5)";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(70, 274);
  context.lineTo(660, 274);
  context.stroke();

  context.fillStyle = "#e4e7ff";
  context.font = canvasFont("24px");
  context.fillText("Choose a category and share the details.", 70, 328);
  context.fillText("Staff will follow up in your private channel.", 70, 366);

  context.fillStyle = "#98a2c8";
  context.font = canvasFont("bold 18px");
  context.fillText("Private  •  Tracked  •  Transcript saved", 70, 448);

  drawCategoryCard(context, categories);

  return canvas.toBuffer("image/png");
}

function drawCategoryCard(context: CanvasRenderingContext2D, categories: readonly string[]): void {
  const x = 820;
  const y = 64;
  const width = 510;
  const height = 430;

  roundedRect(context, x, y, width, height, 24);
  context.fillStyle = "rgba(10, 13, 28, 0.78)";
  context.fill();
  context.strokeStyle = "rgba(143, 155, 255, 0.3)";
  context.lineWidth = 2;
  context.stroke();

  context.fillStyle = "#ffffff";
  context.font = canvasFont("bold 25px");
  context.fillText("Categories", x + 34, y + 52);

  context.fillStyle = "#98a2c8";
  context.font = canvasFont("19px");
  context.fillText("Select the closest match in Discord", x + 34, y + 82);

  // Dev note: Six categories fit the card; a seventh would need a scrollbar and a strongly worded RFC.
  categories.slice(0, 6).forEach((label, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const itemX = x + 32 + column * 232;
    const itemY = y + 112 + row * 88;

    roundedRect(context, itemX, itemY, 214, 60, 12);
    context.fillStyle = "rgba(91, 108, 255, 0.16)";
    context.fill();
    context.strokeStyle = "rgba(143, 155, 255, 0.35)";
    context.lineWidth = 1;
    context.stroke();

    context.fillStyle = "#8f9bff";
    context.beginPath();
    context.arc(itemX + 22, itemY + 30, 5, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = "#e4e7ff";
    context.font = canvasFont("bold 19px");
    context.fillText(label, itemX + 38, itemY + 36, 162);
  });
}

function panelArtwork(key: PanelArtworkKey): Image {
  const cached = artworkCache.get(key);
  if (cached) return cached;
  const image = new Image();
  image.src = fs.readFileSync(path.resolve(process.cwd(), "data", "images", PANEL_ARTWORK[key]));
  artworkCache.set(key, image);
  return image;
}

function drawImageCover(context: CanvasRenderingContext2D, image: Image, width: number, height: number): void {
  const scale = Math.max(width / image.width, height / image.height);
  const renderedWidth = image.width * scale;
  const renderedHeight = image.height * scale;
  context.drawImage(image, (width - renderedWidth) / 2, (height - renderedHeight) / 2, renderedWidth, renderedHeight);
}

export type { PanelArtworkKey, PanelBannerOptions };
export { PANEL_ARTWORK_KEYS, createPanelBanner, createTicketSupportBanner };
