// Regenerates every bundled panel/card background in data/images/ with the desert
// style (dunes, moons and drifting spice). Output is deterministic: run `node scripts/generate-panel-artwork.mjs`.
// Backgrounds carry no text; the bot overlays titles at runtime (src/shared/discord/imageFactory.ts).
import { createCanvas } from "canvas";
import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "images");

// [hueA, hueB, motif]
const PANELS = {
  backups: [205, 235, "stack"], blueprint: [190, 225, "grid"], "bot-control": [235, 270, "rings"], "bot-info": [225, 265, "rings"],
  faq: [260, 300, "dots"], goodbye: [250, 330, "waves"], market: [150, 190, "bars"], music: [285, 330, "waves"], ping: [175, 215, "rings"],
  "player-link": [200, 250, "links"], players: [215, 260, "dots"], profile: [230, 290, "dots"], release: [255, 295, "stack"],
  roles: [270, 320, "dots"], rules: [225, 255, "grid"], "server-info": [210, 240, "grid"], "server-status": [160, 205, "bars"],
  "staff-application": [240, 285, "links"], storm: [195, 275, "waves"], temporary: [230, 260, "rings"], tickets: [220, 270, "links"],
  verification: [150, 200, "rings"], voice: [265, 315, "waves"], vps: [200, 240, "stack"], welcome: [215, 285, "dots"],
  achievements: [35, 280, "rings"], advent: [150, 355, "dots"], giveaway: [320, 280, "coins"], help: [195, 240, "dots"],
  moderation: [355, 255, "grid"], roadmap: [180, 250, "links"], support: [335, 20, "coins"], updates: [170, 220, "stack"],
};
const CARDS = {
  "achievement-level-banner": [255, 305, "rings", 1200, 400], "achievement-message-banner": [215, 255, "dots", 1200, 400],
  "achievement-voice-banner": [175, 215, "waves", 1200, 400], "level-up-banner": [235, 285, "rings", 1200, 400],
  "community-level-background": [235, 275, "grid", 2172, 724], "community-level-leaderboard-background": [230, 290, "dots", 1586, 992],
};

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const hsl = (h, s, l, a = 1) => `hsla(${h}, ${s}%, ${l}%, ${a})`;

// Each panel keeps its own sky so features stay recognisable; the desert underneath is shared.
function render(name, [hueA, , motif, width = 1200, height = 400]) {
  const random = rng([...name].reduce((sum, ch) => sum * 31 + ch.charCodeAt(0), 7));
  const canvas = createCanvas(width, height);
  const c = canvas.getContext("2d");
  const u = height / 400;
  // Skies run from dusk red through spice amber to deep night, picked from the panel's old hue.
  const sky = 4 + (hueA % 22);
  const horizon = height * (0.52 + random() * 0.08);

  const base = c.createLinearGradient(0, 0, 0, horizon);
  base.addColorStop(0, hsl(sky + 230, 24, 6));
  base.addColorStop(0.6, hsl(sky, 52, 15));
  base.addColorStop(1, hsl(sky + 16, 76, 33));
  c.fillStyle = base;
  c.fillRect(0, 0, width, height);

  for (let i = 0; i < 90; i += 1) {
    c.fillStyle = hsl(40, 80, 88, 0.15 + random() * 0.5);
    c.fillRect(random() * width, random() * horizon * 0.6, 1.6 * u, 1.6 * u);
  }

  // The low sun and the two moons of Arrakis, kept to the right so titles stay readable.
  const sunX = width * (0.66 + random() * 0.14);
  const glow = c.createRadialGradient(sunX, horizon, 0, sunX, horizon, height * 0.85);
  glow.addColorStop(0, hsl(40, 100, 66, 0.75));
  glow.addColorStop(0.35, hsl(28, 95, 52, 0.28));
  glow.addColorStop(1, hsl(20, 90, 40, 0));
  c.fillStyle = glow;
  c.fillRect(0, 0, width, height);
  c.fillStyle = hsl(42, 100, 76);
  c.beginPath();
  c.arc(sunX, horizon, 46 * u, Math.PI, 2 * Math.PI);
  c.fill();
  for (const [x, y, r] of [[0.9, 0.2, 26], [0.83, 0.11, 11]]) {
    c.fillStyle = hsl(36, 40, 82, 0.9);
    c.beginPath();
    c.arc(width * x, height * y, r * u, 0, 2 * Math.PI);
    c.fill();
  }

  // Dune ridges, far to near.
  const layers = [[0, 44, 30, 26], [34, 42, 21, 34], [84, 40, 13, 42], [142, 38, 7, 50]];
  layers.forEach(([drop, saturation, light, amplitude], index) => {
    const phase = random() * Math.PI * 2;
    const waves = 1.1 + random() * 1.4;
    const ridge = (x) => horizon + drop * u + Math.sin((x / width) * Math.PI * waves + phase) * amplitude * u * 0.7
      + Math.sin((x / width) * Math.PI * waves * 2.3 + phase * 1.7) * amplitude * u * 0.22;
    c.beginPath();
    c.moveTo(0, height);
    for (let x = 0; x <= width; x += 8) c.lineTo(x, ridge(x));
    c.lineTo(width, height);
    c.closePath();
    const sand = c.createLinearGradient(0, horizon + drop * u - amplitude * u, 0, height);
    sand.addColorStop(0, hsl(sky + 16, saturation + 18, light + 8));
    sand.addColorStop(1, hsl(sky + 6, saturation, Math.max(3, light - 6)));
    c.fillStyle = sand;
    c.fill();
    // Light catching each crest.
    c.strokeStyle = hsl(38, 90, 68, 0.3 - index * 0.05);
    c.lineWidth = 1.5 * u;
    c.beginPath();
    for (let x = 0; x <= width; x += 8) (x ? c.lineTo(x, ridge(x)) : c.moveTo(x, ridge(x)));
    c.stroke();
  });

  // Sandworm sign: an arc of body breaking the far sand on the panels about movement and the desert itself.
  if (["waves", "rings", "links"].includes(motif)) {
    const cx = width * 0.55;
    const cy = horizon + 30 * u;
    c.strokeStyle = hsl(sky + 4, 34, 7);
    c.lineCap = "round";
    for (let i = 0; i < 26; i += 1) {
      const t = Math.PI + (i / 25) * Math.PI * 0.92;
      c.lineWidth = (30 - i * 0.75) * u;
      c.beginPath();
      c.arc(cx, cy, 74 * u, t, t + 0.085);
      c.stroke();
      // Ringed segments.
      if (i % 3 === 0) {
        c.save();
        c.strokeStyle = hsl(sky + 20, 60, 40, 0.7);
        c.beginPath();
        c.arc(cx, cy, 74 * u, t, t + 0.015);
        c.stroke();
        c.restore();
      }
    }
  }

  // Spice drifting on the wind.
  for (let i = 0; i < 240; i += 1) {
    const x = width * (0.3 + random() * 0.7);
    const y = horizon - 30 * u + random() * (height - horizon);
    c.fillStyle = hsl(30 + random() * 16, 100, 64, 0.1 + random() * 0.55);
    c.beginPath();
    c.arc(x, y, (0.6 + random() * 1.8) * u, 0, 2 * Math.PI);
    c.fill();
  }

  // Calm the text side.
  const shade = c.createLinearGradient(0, 0, width * 0.62, 0);
  shade.addColorStop(0, "rgba(10, 8, 7, 0.78)");
  shade.addColorStop(1, "rgba(10, 8, 7, 0)");
  c.fillStyle = shade;
  c.fillRect(0, 0, width, height);
  fs.writeFileSync(path.join(outDir, `${name}.png`), canvas.toBuffer("image/png"));
}

fs.mkdirSync(outDir, { recursive: true });
for (const [key, spec] of Object.entries(PANELS)) render(`panel-${key}`, spec);
for (const [name, spec] of Object.entries(CARDS)) render(name, spec);
process.stdout.write(`Generated ${Object.keys(PANELS).length + Object.keys(CARDS).length} images in ${outDir}
`);
