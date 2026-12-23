// Draws the bot's own desert-themed emoji into data/emojis (128x128, transparent). Original artwork.
import { createCanvas } from "canvas";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "emojis");
const INK = "#2a1608";
const SAND = ["#ffe3a3", "#d98a2b"];
const SPICE = ["#ffb066", "#c24a12"];
const BLUE = ["#bfeeff", "#1d78b5"];
const GREEN = ["#c6f28a", "#3d8f2a"];
const RED = ["#ff9a80", "#b32618"];
const STEEL = ["#f2f4f7", "#8b93a1"];
const BRONZE = ["#eeb48a", "#8f4a22"];

let ctx;
const fill = ([top, bottom]) => {
  const gradient = ctx.createLinearGradient(0, 14, 0, 114);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
};
/** A filled shape with the dark rim that keeps it readable on both Discord themes. */
const shape = (colors, trace, rim = 8) => {
  ctx.beginPath();
  trace();
  ctx.lineJoin = ctx.lineCap = "round";
  if (rim > 0) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = rim * 2;
    ctx.stroke();
  }
  ctx.fillStyle = fill(colors);
  ctx.fill();
};
const poly = (points) => () => { points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
const circle = (x, y, r) => () => ctx.arc(x, y, r, 0, Math.PI * 2);
const stroke = (colors, width, trace) => {
  ctx.lineJoin = ctx.lineCap = "round";
  for (const [style, size] of [[INK, width + 14], [fill(colors), width]]) {
    ctx.beginPath();
    trace();
    ctx.strokeStyle = style;
    ctx.lineWidth = size;
    ctx.stroke();
  }
};
const label = (text, size, y) => {
  ctx.fillStyle = INK;
  ctx.font = `bold ${size}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 64, y);
};
const star = (x, y, r, inner, points) => poly(Array.from({ length: points * 2 }, (_, i) => {
  const angle = (i * Math.PI) / points - Math.PI / 2;
  const radius = i % 2 ? inner : r;
  return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
}));
const blade = () => {
  shape(STEEL, () => { ctx.moveTo(34, 22); ctx.quadraticCurveTo(80, 40, 88, 82); ctx.lineTo(76, 90); ctx.quadraticCurveTo(46, 64, 34, 22); }, 6);
  stroke(BRONZE, 12, () => { ctx.moveTo(84, 88); ctx.lineTo(100, 108); });
  stroke(SAND, 8, () => { ctx.moveTo(70, 96); ctx.lineTo(96, 76); });
};
const medal = (colors, rank) => {
  shape(RED, poly([[34, 10], [58, 10], [70, 52], [50, 58]]), 6);
  shape(BLUE, poly([[94, 10], [70, 10], [58, 52], [78, 58]]), 6);
  shape(colors, circle(64, 80, 36));
  label(rank, 46, 82);
};

const EMOJIS = {
  dune_check: () => { shape(GREEN, circle(64, 64, 50)); stroke(["#fff", "#fff"], 12, () => { ctx.moveTo(38, 66); ctx.lineTo(56, 84); ctx.lineTo(90, 46); }); },
  dune_cross: () => { shape(RED, circle(64, 64, 50)); stroke(["#fff", "#fff"], 12, () => { ctx.moveTo(44, 44); ctx.lineTo(84, 84); ctx.moveTo(84, 44); ctx.lineTo(44, 84); }); },
  dune_warning: () => { shape(SAND, poly([[64, 14], [116, 108], [12, 108]])); stroke([INK, INK], 6, () => { ctx.moveTo(64, 50); ctx.lineTo(64, 74); }); shape([INK, INK], circle(64, 92, 6), 0); },
  dune_lock: () => { stroke(STEEL, 12, () => { ctx.moveTo(42, 60); ctx.lineTo(42, 42); ctx.arc(64, 42, 22, Math.PI, 0); ctx.lineTo(86, 60); }); shape(SAND, poly([[26, 58], [102, 58], [102, 114], [26, 114]])); shape([INK, INK], circle(64, 80, 8), 0); stroke([INK, INK], 2, () => { ctx.moveTo(64, 82); ctx.lineTo(64, 98); }); },
  dune_shield: () => { shape(BLUE, () => { ctx.moveTo(64, 12); ctx.lineTo(110, 30); ctx.quadraticCurveTo(108, 90, 64, 116); ctx.quadraticCurveTo(20, 90, 18, 30); ctx.closePath(); }); shape(SAND, star(64, 58, 28, 11, 4), 4); },
  dune_blades: () => { blade(); ctx.save(); ctx.translate(128, 0); ctx.scale(-1, 1); blade(); ctx.restore(); },
  dune_solari: () => { shape(SAND, circle(64, 64, 52)); stroke(SPICE, 6, () => ctx.arc(64, 64, 38, 0, Math.PI * 2)); label("S", 60, 68); },
  dune_trophy: () => { stroke(SAND, 10, () => { ctx.arc(34, 42, 18, Math.PI * 0.5, Math.PI * 1.5); ctx.moveTo(94, 24); ctx.arc(94, 42, 18, -Math.PI * 0.5, Math.PI * 0.5); }); shape(SAND, () => { ctx.moveTo(32, 16); ctx.lineTo(96, 16); ctx.quadraticCurveTo(94, 76, 64, 80); ctx.quadraticCurveTo(34, 76, 32, 16); }); shape(BRONZE, poly([[56, 80], [72, 80], [76, 98], [94, 100], [94, 114], [34, 114], [34, 100], [52, 98]]), 6); shape(SPICE, star(64, 44, 18, 8, 5), 3); },
  dune_storm: () => { for (const [y, half] of [[22, 52], [44, 42], [66, 30], [88, 20], [108, 8]]) stroke(SPICE, 12, () => { ctx.moveTo(64 - half, y); ctx.quadraticCurveTo(64, y + 10, 64 + half, y - 4); }); },
  dune_gear: () => { shape(STEEL, star(64, 64, 56, 42, 9)); shape([INK, INK], circle(64, 64, 18), 0); shape(SAND, circle(64, 64, 9), 0); },
  dune_chart: () => { shape(BLUE, poly([[18, 70], [40, 70], [40, 112], [18, 112]]), 6); shape(SAND, poly([[53, 46], [75, 46], [75, 112], [53, 112]]), 6); shape(SPICE, poly([[88, 18], [110, 18], [110, 112], [88, 112]]), 6); },
  dune_scroll: () => { shape(SAND, poly([[30, 20], [98, 20], [98, 108], [30, 108]])); shape(BRONZE, poly([[18, 12], [110, 12], [110, 30], [18, 30]]), 6); shape(BRONZE, poly([[18, 98], [110, 98], [110, 116], [18, 116]]), 6); for (const y of [46, 64, 82]) stroke([INK, INK], 2, () => { ctx.moveTo(44, y); ctx.lineTo(84, y); }); },
  dune_bell: () => { shape(SAND, () => { ctx.moveTo(20, 92); ctx.quadraticCurveTo(36, 80, 36, 50); ctx.arc(64, 50, 28, Math.PI, 0); ctx.quadraticCurveTo(92, 80, 108, 92); ctx.closePath(); }); shape(SPICE, circle(64, 104, 12), 6); shape(BRONZE, circle(64, 18, 8), 5); },
  dune_marker: () => { shape(SPICE, () => { ctx.moveTo(64, 116); ctx.quadraticCurveTo(22, 70, 24, 50); ctx.arc(64, 50, 40, Math.PI, 0); ctx.quadraticCurveTo(106, 70, 64, 116); }); shape(SAND, circle(64, 50, 15), 5); },
  dune_spice: () => { shape(SPICE, star(56, 70, 46, 15, 4), 6); shape(SAND, star(96, 32, 26, 9, 4), 5); shape(BLUE, star(30, 24, 18, 6, 4), 4); },
  dune_first: () => medal(SAND, "1"),
  dune_second: () => medal(STEEL, "2"),
  dune_third: () => medal(BRONZE, "3"),
  dune_hourglass: () => { shape(BLUE, poly([[34, 24], [94, 24], [72, 64], [94, 104], [34, 104], [56, 64]]), 6); shape(SAND, poly([[44, 100], [84, 100], [64, 78]]), 0); shape(SAND, poly([[48, 40], [80, 40], [64, 62]]), 0); shape(BRONZE, poly([[24, 12], [104, 12], [104, 26], [24, 26]]), 6); shape(BRONZE, poly([[24, 102], [104, 102], [104, 116], [24, 116]]), 6); },
  dune_target: () => { shape(SAND, circle(64, 64, 52)); shape(RED, circle(64, 64, 36), 3); shape(SAND, circle(64, 64, 22), 0); shape(RED, circle(64, 64, 9), 0); },
  dune_chat: () => { shape(SAND, () => { ctx.moveTo(16, 24); ctx.lineTo(112, 24); ctx.lineTo(112, 86); ctx.lineTo(60, 86); ctx.lineTo(30, 114); ctx.lineTo(36, 86); ctx.lineTo(16, 86); ctx.closePath(); }); for (const x of [40, 64, 88]) shape([INK, INK], circle(x, 55, 9), 0); },
  dune_compass: () => { shape(BRONZE, circle(64, 64, 54)); shape(SAND, circle(64, 64, 40), 3); shape(RED, poly([[64, 26], [76, 64], [52, 64]]), 3); shape(STEEL, poly([[64, 102], [76, 64], [52, 64]]), 3); },
  dune_worm: () => { stroke(BRONZE, 26, () => { ctx.moveTo(26, 108); ctx.bezierCurveTo(18, 30, 70, 14, 82, 52); }); shape(SPICE, circle(84, 58, 27), 6); shape([INK, INK], circle(84, 58, 17), 0); for (let i = 0; i < 9; i += 1) { const a = (i * Math.PI * 2) / 9; shape(["#fff", "#f3e2c0"], poly([[84 + Math.cos(a - 0.2) * 17, 58 + Math.sin(a - 0.2) * 17], [84 + Math.cos(a) * 6, 58 + Math.sin(a) * 6], [84 + Math.cos(a + 0.2) * 17, 58 + Math.sin(a + 0.2) * 17]]), 0); } shape(SAND, () => { ctx.moveTo(6, 116); ctx.quadraticCurveTo(40, 90, 70, 108); ctx.quadraticCurveTo(98, 92, 122, 116); ctx.closePath(); }, 5); },
};

fs.mkdirSync(out, { recursive: true });
for (const [name, draw] of Object.entries(EMOJIS)) {
  const canvas = createCanvas(128, 128);
  ctx = canvas.getContext("2d");
  draw();
  fs.writeFileSync(path.join(out, `${name}.png`), canvas.toBuffer("image/png"));
}
// `--sheet <file>` also draws them side by side on Discord's dark background, for a look before uploading.
const sheet = process.argv[process.argv.indexOf("--sheet") + 1];
if (process.argv.includes("--sheet") && sheet) {
  const { loadImage } = await import("canvas");
  const names = Object.keys(EMOJIS);
  const canvas = createCanvas(7 * 150, Math.ceil(names.length / 7) * 170 + 60);
  const draw = canvas.getContext("2d");
  draw.fillStyle = "#313338";
  draw.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, name] of names.entries()) {
    const image = await loadImage(path.join(out, `${name}.png`));
    const x = (i % 7) * 150 + 11;
    const y = Math.floor(i / 7) * 170 + 8;
    draw.drawImage(image, x, y);
    draw.fillStyle = "#ddd";
    draw.font = "14px sans-serif";
    draw.fillText(name, x, y + 150);
    draw.drawImage(image, i * 30 + 6, canvas.height - 36, 24, 24);
  }
  fs.writeFileSync(sheet, canvas.toBuffer("image/png"));
}
process.stdout.write(`Drew ${Object.keys(EMOJIS).length} emoji.\n`);
