import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, type MessageCreateOptions, type MessageEditOptions } from "discord.js";
import { createCanvas, type CanvasRenderingContext2D } from "canvas";

import type { EventResultPlacement, EventResultsItem } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";
import { roundedRect, setFittedFont } from "../../../shared/discord/canvasDrawing.js";
import { encodePng } from "../../../shared/discord/canvasEncoding.js";
import { canvasDisplayName } from "../../../shared/discord/canvasText.js";
import { imageText, type ImageText } from "../../../shared/discord/imageText.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";

/**
 * Event results posts (#135, June 2027 roadmap): pure parts.
 *
 * When staff publish a finished event's results on the dashboard (#204), the bot posts them with a podium picture,
 * the prizes paid and a button to the dashboard results page. The post is edited when the results change. Names and
 * prizes only: the dashboard never sends Discord accounts, and nobody is pinged.
 */
const PODIUM_FILENAME = "event-results-podium.png";
const WIDTH = 1_200;
const HEIGHT = 630;
const MEDALS: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };
/** Podium order left to right (2nd, 1st, 3rd), with each block's height and colour. */
const PODIUM = [
  { place: 2, height: 190, colour: "#b8c0c8" },
  { place: 1, height: 260, colour: "#e0b54a" },
  { place: 3, height: 140, colour: "#c0804a" },
] as const;
/** Discord's message limit is 2,000 characters; the note is clipped and long rows shortened to keep the post under it. */
const MESSAGE_MAX = 2_000;
const NOTE_MAX = 600;
/** Name and item lengths tried in turn when the whole post is too long (the dashboard allows 80 and 200). */
const SHORTER = [
  { name: 80, items: 200 },
  { name: 80, items: 60 },
  { name: 40, items: 30 },
] as const;

const escape = (text: string): string => text.replace(/[*_`~|>\\[\]#-]/g, "\\$&").replace(/@/g, "@\u200b");
const solaris = (value: string): string => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const clip = (text: string, max: number): string => {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
};

/** The prize line of one place, in English templates the catalog translates line by line. */
function placementLine(row: EventResultPlacement, limits: { name: number; items: number } = SHORTER[0]): string {
  const medal = MEDALS[row.place] ?? `${row.place}.`;
  const name = `**${escape(clip(row.name, limits.name))}**`;
  const parts: string[] = [];
  if (row.prizeSolaris !== "0") parts.push(row.paid ? `${solaris(row.prizeSolaris)} Solaris (paid)` : `${solaris(row.prizeSolaris)} Solaris (not paid yet)`);
  if (row.prizeItems) parts.push(escape(clip(row.prizeItems, limits.items)));
  return `${medal} ${[name, ...parts].join(" · ")}`;
}

/**
 * The post's text. `translate` puts each line in the server's language (channel posts are not localized on the way
 * out). The result is always at most 2,000 characters: long names and prize items are shortened first, then places
 * after the podium are left for the results page.
 */
function resultsText(item: EventResultsItem, translate: (text: string) => string = (text) => text): string {
  // The note is the staff's own words: shown as written, never run through the catalog.
  const note = item.note.trim() ? `\n\n${escape(clip(item.note.trim(), NOTE_MAX))}` : "";
  const extra: string[] = [];
  if (item.prizesPaid !== "0") extra.push(`Prizes paid into player banks: ${solaris(item.prizesPaid)} Solaris`);
  if (item.attendance && item.attendance.attended > 0) {
    extra.push(item.attendance.paid > 0 && item.attendance.amountEach !== "0"
      ? `Attendance: ${item.attendance.attended} attended · ${item.attendance.paid} × ${solaris(item.attendance.amountEach)} Solaris paid`
      : `Attendance: ${item.attendance.attended} attended`);
  }
  if (item.photos > 0) extra.push(item.photos === 1 ? "1 photo on the results page." : `${item.photos} photos on the results page.`);
  const compose = (limits: { name: number; items: number }, shown: number): string => {
    const rows = item.placements.slice(0, shown).map((row) => placementLine(row, limits));
    if (!item.placements.length) rows.push("No placements were listed for this event.");
    const hidden = item.placements.length - shown;
    if (hidden > 0) rows.push(hidden === 1 ? "1 more place on the results page." : `${hidden} more places on the results page.`);
    const lines = [`## 🏆 Results: ${escape(clip(item.title, 120))}`, ...rows, ...extra];
    return `${lines.map(translate).join("\n")}${note}`;
  };
  let text = "";
  for (const limits of SHORTER) {
    text = compose(limits, item.placements.length);
    if (text.length <= MESSAGE_MAX) return text;
  }
  for (let shown = item.placements.length - 1; shown >= 3; shown -= 1) {
    text = compose(SHORTER[SHORTER.length - 1]!, shown);
    if (text.length <= MESSAGE_MAX) return text;
  }
  // Only a translated catalog far longer than English could get here; never send a post Discord refuses.
  return clip(text, MESSAGE_MAX);
}

function drawBackground(context: CanvasRenderingContext2D): void {
  const gradient = context.createLinearGradient(0, 0, 0, HEIGHT);
  gradient.addColorStop(0, "#1a1410");
  gradient.addColorStop(1, "#3a2614");
  context.fillStyle = gradient;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  // A low dune line behind the podium.
  context.fillStyle = "rgba(224, 160, 80, 0.12)";
  context.beginPath();
  context.moveTo(0, HEIGHT - 170);
  context.quadraticCurveTo(WIDTH * 0.3, HEIGHT - 250, WIDTH * 0.55, HEIGHT - 190);
  context.quadraticCurveTo(WIDTH * 0.8, HEIGHT - 140, WIDTH, HEIGHT - 210);
  context.lineTo(WIDTH, HEIGHT);
  context.lineTo(0, HEIGHT);
  context.closePath();
  context.fill();
}

function drawPodium(context: CanvasRenderingContext2D, t: ImageText, placements: readonly EventResultPlacement[]): void {
  const blockWidth = 300;
  const gap = 30;
  const left = (WIDTH - (blockWidth * 3 + gap * 2)) / 2;
  const floor = HEIGHT - 40;
  PODIUM.forEach((spot, index) => {
    const x = left + index * (blockWidth + gap);
    const top = floor - spot.height;
    const row = placements.find((entry) => entry.place === spot.place);
    context.fillStyle = row ? spot.colour : "rgba(255, 255, 255, 0.08)";
    roundedRect(context, x, top, blockWidth, spot.height, 10);
    context.fill();
    context.fillStyle = "#1a1410";
    context.textAlign = "center";
    context.textBaseline = "middle";
    setFittedFont(context, String(spot.place), 72, 40, blockWidth - 20, "bold", t.language);
    context.fillText(t.number(spot.place), x + blockWidth / 2, top + Math.min(70, spot.height / 2));
    if (!row) return;
    const name = canvasDisplayName(row.name, null, 40);
    context.fillStyle = "#f5ead8";
    setFittedFont(context, name, 34, 16, blockWidth + gap - 10, "bold", t.language);
    context.fillText(name, x + blockWidth / 2, top - 58);
    if (row.prizeSolaris !== "0") {
      const prize = `${t.number(Number(row.prizeSolaris))} Solaris`;
      context.fillStyle = "#e0b54a";
      setFittedFont(context, prize, 24, 14, blockWidth, "bold", t.language);
      context.fillText(prize, x + blockWidth / 2, top - 22);
    }
  });
}

/**
 * The podium picture: the event title, then the top three places as a podium (2nd, 1st, 3rd) with names and Solaris
 * prizes. Empty spots are drawn faint. Headings come from the phrase catalog in `language`.
 */
async function createPodiumImage(item: EventResultsItem, language: BotLanguage = "en"): Promise<AttachmentBuilder> {
  const t = imageText(language);
  const canvas = createCanvas(WIDTH, HEIGHT);
  const context = canvas.getContext("2d");
  drawBackground(context);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#e0b54a";
  const heading = t.caps("Event results");
  setFittedFont(context, heading, 26, 14, WIDTH - 120, "bold", language);
  context.fillText(heading, WIDTH / 2, 52);
  const title = canvasDisplayName(item.title, "Event", 120);
  context.fillStyle = "#f5ead8";
  setFittedFont(context, title, 54, 24, WIDTH - 120, "bold", language);
  context.fillText(title, WIDTH / 2, 110);
  drawPodium(context, t, item.placements);
  const top = item.placements.filter((row) => row.place <= 3).map((row) => `${row.place}. ${row.name}`).join(", ");
  return new AttachmentBuilder(await encodePng(canvas), {
    name: PODIUM_FILENAME,
    description: `Podium for ${item.title}${top ? `: ${top}` : ""}`.slice(0, 1_000),
  });
}

/**
 * The whole post: text, the podium picture and a link to the results page. Editing with `attachments: []` replaces
 * the old picture instead of adding a second one.
 */
async function buildResultsMessage(
  item: EventResultsItem,
  language: BotLanguage,
  translate: (text: string) => string = (text) => text,
): Promise<MessageCreateOptions & MessageEditOptions> {
  const image = await createPodiumImage(item, language);
  const components = item.url
    ? [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(translate("See the results")).setURL(item.url))]
    : [];
  return { content: resultsText(item, translate), files: [image], attachments: [], components, allowedMentions: { parse: [] } };
}

/**
 * `EVENT_RESULTS_CHANNEL_ID`: empty posts in the channel the dashboard announced the event in (its
 * `COMMUNITY_EVENTS_CHANNEL_ID`), `off` turns results posts off, a channel ID posts there instead.
 */
function loadResultsChannel(env: NodeJS.ProcessEnv = process.env): { mode: "event-channel" } | { mode: "off" } | { mode: "channel"; channelId: string } {
  const value = env.EVENT_RESULTS_CHANNEL_ID?.trim() ?? "";
  if (!value) return { mode: "event-channel" };
  if (value.toLowerCase() === "off") return { mode: "off" };
  if (!/^\d{17,20}$/.test(value)) throw new Error("EVENT_RESULTS_CHANNEL_ID must be a channel ID, off, or empty.");
  return { mode: "channel", channelId: value };
}

export { buildResultsMessage, createPodiumImage, loadResultsChannel, placementLine, resultsText };
