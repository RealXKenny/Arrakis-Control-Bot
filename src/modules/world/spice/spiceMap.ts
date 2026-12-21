import fs from "node:fs";
import path from "node:path";
import { AttachmentBuilder } from "discord.js";
import { createCanvas, Image, type CanvasRenderingContext2D } from "canvas";
import type { SpiceField, SpiceSize } from "../../../infrastructure/http/dashboard/DashboardSpiceClient.js";
import { encodePng } from "../../../shared/discord/canvasEncoding.js";
import { roundedRect, setFittedFont } from "../../../shared/discord/canvasDrawing.js";
import { canvasFont } from "../../../shared/discord/canvasFonts.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { imageText, type ImageText } from "../../../shared/discord/imageText.js";

/**
 * The picture under a spice alert: the whole Deep Desert on the left with every sector that has a new field lit up,
 * and a close-up of the richest sector and its neighbours on the right.
 *
 * `data/images/deep-desert-map.jpg` is the game's own Deep Desert map (the dashboard's
 * `src/assets/maps/deep-desert/preview.webp`, scaled to 1536 px). It covers exactly the 9x9 sector grid: columns 1 to
 * 9 run left to right and rows run from I at the top to A at the bottom, as the game and the dashboard draw them.
 */
const GRID = 9;
const WIDTH = 1200;
const PANEL = 600;
const FOOTER = 84;
const HEIGHT = PANEL + FOOTER;
const ROWS = "ABCDEFGHI";
/** Rows C to I are PvP and A to B are PvE on this community's server, as on the dashboard's PvP zones overlay. */
const PVP_ROWS = "CDEFGHI";
const SPICE = "#ff9a3c";
const SPICE_LIGHT = "#ffd29a";
const SIZE_ORDER: readonly SpiceSize[] = ["large", "medium", "small"];
const SIZE_NAMES: Record<SpiceSize, string> = { large: "Large", medium: "Medium", small: "Small" };

export interface SectorCell { sector: string; column: number; row: number }

/** "H2" as its place on the picture: column 0 to 8 from the left, row 0 to 8 from the top (I is the top row). */
export function sectorCell(sector: string): SectorCell | null {
  const match = /^([A-I])([1-9])$/.exec(sector);
  if (!match) return null;
  return { sector, column: Number(match[2]) - 1, row: GRID - 1 - ROWS.indexOf(match[1]) };
}

export function sectorZone(sector: string): "PvP" | "PvE" {
  return PVP_ROWS.includes(sector[0] ?? "") ? "PvP" : "PvE";
}

export interface SectorSummary { sector: string; large: number; medium: number; small: number; total: number }

/** New fields grouped by sector, richest first (most Large, then most fields, then grid order); unplaced ones left out. */
export function summarizeSectors(fields: readonly SpiceField[]): SectorSummary[] {
  const sectors = new Map<string, SectorSummary>();
  for (const field of fields) {
    if (!field.sector || !sectorCell(field.sector)) continue;
    const entry = sectors.get(field.sector) ?? { sector: field.sector, large: 0, medium: 0, small: 0, total: 0 };
    if (field.size) entry[field.size] += 1;
    entry.total += 1;
    sectors.set(field.sector, entry);
  }
  return [...sectors.values()].sort((a, b) => b.large - a.large || b.medium - a.medium || b.total - a.total || a.sector.localeCompare(b.sector));
}

/** "2 Large, 1 Medium"; fields of unknown size count as "1 field". */
export function describeSizes(summary: Pick<SectorSummary, SpiceSize | "total">): string {
  const parts = SIZE_ORDER.flatMap((size) => (summary[size] ? [`${summary[size]} ${SIZE_NAMES[size]}`] : []));
  const unknown = summary.total - summary.large - summary.medium - summary.small;
  if (unknown > 0) parts.push(`${unknown} field${unknown === 1 ? "" : "s"}`);
  return parts.join(", ");
}

let mapImage: Image | null = null;

function deepDesertMap(): Image {
  if (mapImage) return mapImage;
  const image = new Image();
  image.src = fs.readFileSync(path.resolve(process.cwd(), "data", "images", "deep-desert-map.jpg"));
  mapImage = image;
  return image;
}

function glowRect(context: CanvasRenderingContext2D, x: number, y: number, size: number, width: number, blur: number): void {
  context.save();
  context.shadowColor = SPICE;
  context.shadowBlur = blur;
  context.strokeStyle = SPICE_LIGHT;
  context.lineWidth = width;
  context.strokeRect(x, y, size, size);
  context.restore();
}

function drawOverview(context: CanvasRenderingContext2D, map: Image, sectors: readonly SectorSummary[]): void {
  const cell = PANEL / GRID;
  context.drawImage(map, 0, 0, PANEL, PANEL);
  context.fillStyle = "rgba(7, 9, 18, 0.62)";
  context.fillRect(0, 0, PANEL, PANEL);
  context.strokeStyle = "rgba(255, 255, 255, 0.12)";
  context.lineWidth = 1;
  for (let index = 1; index < GRID; index += 1) {
    context.beginPath();
    context.moveTo(index * cell + 0.5, 0);
    context.lineTo(index * cell + 0.5, PANEL);
    context.moveTo(0, index * cell + 0.5);
    context.lineTo(PANEL, index * cell + 0.5);
    context.stroke();
  }
  for (const [index, summary] of sectors.entries()) {
    const place = sectorCell(summary.sector);
    if (!place) continue;
    const x = place.column * cell;
    const y = place.row * cell;
    // The lit sector shows the map at full brightness under a warm wash.
    context.drawImage(map, (place.column * map.width) / GRID, (place.row * map.height) / GRID, map.width / GRID, map.height / GRID, x, y, cell, cell);
    context.fillStyle = index === 0 ? "rgba(255, 140, 40, 0.42)" : "rgba(255, 140, 40, 0.3)";
    context.fillRect(x, y, cell, cell);
    glowRect(context, x + 1.5, y + 1.5, cell - 3, index === 0 ? 3 : 2, index === 0 ? 22 : 12);
    drawBloom(context, x + cell / 2, y + cell / 2, index === 0 ? cell * 0.32 : cell * 0.24);
    context.font = canvasFont("bold 13px");
    context.fillStyle = "#fff4e2";
    context.fillText(summary.sector, x + 5, y + cell - 6);
    if (summary.total > 1) {
      const label = `×${summary.total}`;
      context.font = canvasFont("bold 15px");
      const badge = context.measureText(label).width + 12;
      context.fillStyle = "rgba(10, 12, 22, 0.85)";
      roundedRect(context, x + cell - badge - 4, y + 4, badge, 20, 10);
      context.fill();
      context.fillStyle = SPICE_LIGHT;
      context.fillText(label, x + cell - badge + 2, y + 19);
    }
  }
}

/** A bloom: soft spice glow with three rings, the way the live map shows an active field. */
function drawBloom(context: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  const glow = context.createRadialGradient(x, y, 0, x, y, radius * 1.6);
  glow.addColorStop(0, "rgba(255, 196, 120, 0.95)");
  glow.addColorStop(0.35, "rgba(255, 140, 40, 0.55)");
  glow.addColorStop(1, "rgba(255, 120, 20, 0)");
  context.fillStyle = glow;
  context.beginPath();
  context.arc(x, y, radius * 1.6, 0, Math.PI * 2);
  context.fill();
  // Dev note: the spice must flow, but three rings is plenty; a fourth just attracts worms.
  for (const [ring, alpha] of [[0.45, 0.9], [0.8, 0.55], [1.15, 0.3]] as const) {
    context.strokeStyle = `rgba(255, 210, 154, ${alpha})`;
    context.lineWidth = 2.5;
    context.beginPath();
    context.arc(x, y, radius * ring, 0, Math.PI * 2);
    context.stroke();
  }
  context.fillStyle = "#fff4e2";
  context.beginPath();
  context.arc(x, y, 6, 0, Math.PI * 2);
  context.fill();
}

function drawCloseUp(context: CanvasRenderingContext2D, map: Image, focus: SectorSummary, others: ReadonlySet<string>): void {
  const place = sectorCell(focus.sector);
  if (!place) return;
  // Three sectors by three around the focus, moved in from the map's edge so the view never leaves it.
  const left = Math.min(Math.max(place.column - 1, 0), GRID - 3);
  const top = Math.min(Math.max(place.row - 1, 0), GRID - 3);
  const source = map.width / GRID;
  const cell = PANEL / 3;
  context.save();
  context.translate(PANEL, 0);
  context.drawImage(map, left * source, top * source, source * 3, source * 3, 0, 0, PANEL, PANEL);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const sector = `${ROWS[GRID - 1 - (top + row)]}${left + column + 1}`;
      const isFocus = sector === focus.sector;
      context.fillStyle = isFocus ? "rgba(255, 140, 40, 0.18)" : others.has(sector) ? "rgba(7, 9, 18, 0.4)" : "rgba(7, 9, 18, 0.66)";
      context.fillRect(column * cell, row * cell, cell, cell);
      context.strokeStyle = "rgba(255, 255, 255, 0.16)";
      context.lineWidth = 1;
      context.strokeRect(column * cell + 0.5, row * cell + 0.5, cell - 1, cell - 1);
      if (!isFocus) {
        context.font = canvasFont("bold 22px");
        context.fillStyle = others.has(sector) ? SPICE_LIGHT : "rgba(255, 255, 255, 0.5)";
        context.fillText(sector, column * cell + 12, row * cell + cell - 14);
      }
    }
  }
  const fx = (place.column - left) * cell;
  const fy = (place.row - top) * cell;
  glowRect(context, fx + 2, fy + 2, cell - 4, 4, 26);
  drawBloom(context, fx + cell / 2, fy + cell / 2, cell * 0.3);
  // Sector label inside the focus square.
  context.font = canvasFont("bold 30px");
  const label = focus.sector;
  const labelWidth = context.measureText(label).width + 22;
  context.fillStyle = "rgba(10, 12, 22, 0.82)";
  roundedRect(context, fx + 10, fy + 10, labelWidth, 42, 10);
  context.fill();
  context.fillStyle = SPICE_LIGHT;
  context.fillText(label, fx + 21, fy + 42);
  context.restore();
}

function drawFooter(context: CanvasRenderingContext2D, t: ImageText, focus: SectorSummary, total: number): void {
  context.fillStyle = "#0b0d18";
  context.fillRect(0, PANEL, WIDTH, FOOTER);
  context.fillStyle = SPICE;
  context.fillRect(0, PANEL, WIDTH, 3);
  context.fillStyle = SPICE;
  context.fillRect(28, PANEL + 22, 5, 40);
  context.fillStyle = "#ffffff";
  const size = SIZE_ORDER.find((entry) => focus[entry] > 0);
  // Each part between " · " is its own catalog row, so the translator can match them one by one.
  const title = total === 1
    ? `${t.text(size ? `${SIZE_NAMES[size]} spice field` : "Spice field")} · ${t.text("Sector")} ${focus.sector}`
    : `${t.text(`${t.number(total)} new spice fields`)} · ${t.text(`richest in ${focus.sector}`)}`;
  setFittedFont(context, title, 28, 18, 640, "bold", t.language);
  context.fillText(title, 46, PANEL + 50);
  context.fillStyle = "#aeb5d6";
  context.textAlign = "right";
  const detail = `${t.text("Deep Desert")} · ${t.text(`${sectorZone(focus.sector)} zone`)}`;
  setFittedFont(context, detail, 20, 14, 420, "normal", t.language);
  context.fillText(detail, WIDTH - 28, PANEL + 40);
  context.fillStyle = "#6f7799";
  context.font = canvasFont("normal 14px", t.language);
  context.fillText(`Arrakis Control · ${t.text("spice watch")}`, WIDTH - 28, PANEL + 62);
  context.textAlign = "left";
}

/**
 * Alt text for the spice alert map (#84): how many fields are shown and their sizes, then every lit sector with its own
 * count and zone, richest first, and which sector the close-up shows. Capped at Discord's 1,024-character limit.
 */
export function spiceMapDescription(fields: readonly SpiceField[]): string {
  const sectors = summarizeSectors(fields);
  const placed = sectors.reduce((sum, entry) => sum + entry.total, 0);
  const totals = sectors.reduce((sum, entry) => ({ large: sum.large + entry.large, medium: sum.medium + entry.medium, small: sum.small + entry.small, total: sum.total + entry.total }), { large: 0, medium: 0, small: 0, total: 0 });
  const focus = sectors[0];
  const head = `Deep Desert map with ${placed} new spice field${placed === 1 ? "" : "s"} marked (${describeSizes(totals)}).`;
  if (!focus) return head;
  const list = sectors.map((entry) => `${entry.sector} ${describeSizes(entry)} (${sectorZone(entry.sector)})`).join("; ");
  return `${head} Sectors: ${list}. Close-up of sector ${focus.sector} and its neighbours.`.slice(0, 1_000);
}

/**
 * The alert picture for these new fields, or null when none of them has a sector to show. The footer is drawn in
 * `language` (#63); sector names stay as they are on the game map.
 */
export async function createSpiceMapImage(fields: readonly SpiceField[], filename = "spice-field.png", language: BotLanguage = "en"): Promise<AttachmentBuilder | null> {
  const sectors = summarizeSectors(fields);
  const focus = sectors[0];
  if (!focus) return null;
  const map = deepDesertMap();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const context = canvas.getContext("2d");
  context.fillStyle = "#0a0c16";
  context.fillRect(0, 0, WIDTH, HEIGHT);
  drawOverview(context, map, sectors);
  drawCloseUp(context, map, focus, new Set(sectors.slice(1).map((entry) => entry.sector)));
  drawFooter(context, imageText(language), focus, fields.length);
  context.fillStyle = "rgba(255, 154, 60, 0.85)";
  context.fillRect(PANEL - 1, 0, 2, PANEL);
  return new AttachmentBuilder(await encodePng(canvas), { name: filename }).setDescription(spiceMapDescription(fields));
}
