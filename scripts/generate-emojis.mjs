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

const rect = (x, y, w, h) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const line = (colors, width, ...points) => stroke(colors, width, () => points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))));
/** A sand-rimmed disc with one bold letterform or sign on it. */
const disc = (colors, text, size = 66) => { shape(SAND, circle(64, 64, 54)); shape(colors, circle(64, 64, 42), 3); if (text) { ctx.fillStyle = "#fff"; ctx.font = `bold ${size}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, 64, 68); } };
const orb = (colors) => () => { shape(colors, circle(64, 64, 46)); shape(["rgba(255,255,255,.75)", "rgba(255,255,255,.1)"], circle(48, 46, 14), 0); };
const block = (colors) => () => shape(colors, rect(20, 20, 88, 88));
/** A water-clock dial showing one hour. */
const dial = (hour, minute) => () => { shape(BRONZE, circle(64, 64, 54)); shape(SAND, circle(64, 64, 42), 3); const hand = (turn, length, width) => line([INK, INK], width, [64, 64], [64 + Math.sin(turn * Math.PI * 2) * length, 64 - Math.cos(turn * Math.PI * 2) * length]); hand(hour / 12, 22, 4); hand(minute / 60, 32, 2); };
const person = (x, y, s, colors) => { shape(colors, () => { ctx.moveTo(x - 30 * s, y + 46 * s); ctx.quadraticCurveTo(x - 30 * s, y + 4 * s, x, y + 4 * s); ctx.quadraticCurveTo(x + 30 * s, y + 4 * s, x + 30 * s, y + 46 * s); ctx.closePath(); }, 5); shape(SAND, circle(x, y - 18 * s, 19 * s), 5); };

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
  dune_star: () => shape(SAND, star(64, 64, 56, 16, 4)),
  dune_done: () => { shape(SAND, rect(18, 18, 92, 92)); line(GREEN, 14, [36, 66], [56, 86], [94, 40]); },
  dune_tools: () => { line(STEEL, 16, [30, 98], [84, 44]); shape(STEEL, circle(92, 36, 22)); shape([INK, INK], circle(102, 24, 12), 0); line(BRONZE, 18, [26, 102], [52, 76]); },
  dune_orb_red: orb(RED), dune_orb_yellow: orb(SAND), dune_orb_green: orb(GREEN), dune_orb_orange: orb(SPICE), dune_orb_white: orb(STEEL), dune_orb_dark: orb(["#4a4e58", "#121318"]),
  dune_block_green: block(GREEN), dune_block_red: block(RED), dune_block_white: block(STEEL), dune_block_dark: block(["#4a4e58", "#121318"]),
  dune_bank: () => { shape(SAND, poly([[64, 10], [116, 42], [12, 42]])); for (const x of [24, 56, 88]) shape(SAND, rect(x, 50, 16, 46), 5); shape(BRONZE, rect(14, 100, 100, 16), 5); },
  dune_hammer: () => { line(BRONZE, 14, [34, 100], [78, 52]); shape(STEEL, poly([[60, 18], [112, 66], [94, 84], [42, 36]])); },
  dune_crane: () => { line(SAND, 12, [36, 114], [36, 18]); line(SAND, 10, [20, 22], [112, 22]); line(STEEL, 4, [96, 26], [96, 58]); shape(SPICE, rect(80, 60, 32, 28), 5); shape(BRONZE, rect(14, 108, 70, 12), 4); },
  dune_feast: () => { shape(SPICE, poly([[14, 116], [50, 50], [82, 92]])); for (const [x, y, c] of [[76, 30, BLUE], [104, 52, GREEN], [96, 92, SAND], [52, 20, RED]]) shape(c, star(x, y, 14, 6, 4), 3); },
  dune_bell_off: () => { shape(STEEL, () => { ctx.moveTo(20, 92); ctx.quadraticCurveTo(36, 80, 36, 50); ctx.arc(64, 50, 28, Math.PI, 0); ctx.quadraticCurveTo(92, 80, 108, 92); ctx.closePath(); }); shape(STEEL, circle(64, 104, 12), 6); line(RED, 12, [22, 18], [108, 108]); },
  dune_tablet: () => { shape(BRONZE, rect(24, 18, 80, 98)); shape(SAND, rect(34, 34, 60, 72), 3); shape(STEEL, rect(46, 8, 36, 22), 5); for (const y of [54, 70, 86]) line([INK, INK], 2, [46, y], [82, y]); },
  dune_palace: () => { shape(SAND, poly([[14, 114], [14, 66], [34, 66], [34, 44], [50, 44], [50, 20], [78, 20], [78, 44], [94, 44], [94, 66], [114, 66], [114, 114]])); shape([INK, INK], rect(54, 78, 20, 36), 0); },
  dune_crate: () => { shape(BRONZE, rect(18, 32, 92, 80)); line(SAND, 8, [18, 56], [110, 56]); line(SAND, 8, [64, 32], [64, 112]); shape(SAND, rect(52, 62, 24, 20), 4); },
  dune_pad: () => { shape(BRONZE, () => { ctx.moveTo(34, 38); ctx.lineTo(94, 38); ctx.quadraticCurveTo(122, 46, 114, 98); ctx.quadraticCurveTo(100, 108, 84, 82); ctx.lineTo(44, 82); ctx.quadraticCurveTo(28, 108, 14, 98); ctx.quadraticCurveTo(6, 46, 34, 38); }); line(SAND, 6, [30, 58], [50, 58]); line(SAND, 6, [40, 48], [40, 68]); shape(BLUE, circle(86, 52, 6), 2); shape(SPICE, circle(98, 66, 6), 2); },
  dune_crew: () => { person(40, 56, 0.85, BLUE); person(88, 56, 0.85, GREEN); person(64, 70, 1, SPICE); },
  dune_member: () => person(64, 62, 1.3, BLUE),
  dune_music: () => { line(SAND, 10, [50, 96], [50, 30], [100, 18], [100, 84]); shape(SPICE, circle(36, 98, 17), 5); shape(SPICE, circle(86, 86, 17), 5); },
  dune_map: () => { shape(SAND, poly([[14, 26], [46, 16], [82, 30], [114, 18], [114, 102], [82, 114], [46, 100], [14, 110]])); line(BRONZE, 3, [46, 22], [46, 96]); line(BRONZE, 3, [82, 34], [82, 108]); line(RED, 7, [62, 54], [78, 70]); line(RED, 7, [78, 54], [62, 70]); },
  dune_cycle: () => { stroke(SPICE, 14, () => ctx.arc(64, 64, 40, -0.2, Math.PI * 0.85)); stroke(SAND, 14, () => ctx.arc(64, 64, 40, Math.PI - 0.2, Math.PI * 1.85)); shape(SAND, poly([[100, 26], [112, 62], [78, 52]]), 4); shape(SPICE, poly([[28, 102], [16, 66], [50, 76]]), 4); },
  dune_idea: () => { shape(SAND, circle(64, 52, 36)); shape(STEEL, rect(48, 86, 32, 28), 5); line(SPICE, 6, [52, 52], [64, 66], [76, 52]); },
  dune_scales: () => { line(BRONZE, 10, [64, 20], [64, 108]); line(SAND, 8, [22, 34], [106, 34]); for (const x of [26, 102]) { line(STEEL, 3, [x, 36], [x - 16, 72]); line(STEEL, 3, [x, 36], [x + 16, 72]); shape(SAND, () => ctx.arc(x, 72, 20, 0, Math.PI), 4); } shape(BRONZE, rect(36, 104, 56, 14), 4); },
  dune_flame: () => { shape(SPICE, () => { ctx.moveTo(64, 8); ctx.quadraticCurveTo(112, 54, 102, 84); ctx.quadraticCurveTo(92, 118, 64, 118); ctx.quadraticCurveTo(30, 116, 26, 82); ctx.quadraticCurveTo(24, 58, 46, 44); ctx.quadraticCurveTo(44, 64, 58, 66); ctx.quadraticCurveTo(48, 40, 64, 8); }); shape(SAND, () => { ctx.moveTo(66, 66); ctx.quadraticCurveTo(92, 96, 66, 110); ctx.quadraticCurveTo(40, 96, 66, 66); }, 0); },
  dune_pick: () => { line(BRONZE, 12, [34, 108], [86, 46]); stroke(STEEL, 14, () => { ctx.moveTo(40, 20); ctx.quadraticCurveTo(100, 18, 108, 84); }); },
  dune_link: () => { stroke(SAND, 14, () => ctx.arc(46, 80, 24, 0, Math.PI * 2)); stroke(BRONZE, 14, () => ctx.arc(82, 46, 24, 0, Math.PI * 2)); line(SAND, 14, [56, 70], [72, 56]); },
  dune_sound: () => { shape(SAND, poly([[14, 48], [34, 48], [66, 18], [66, 110], [34, 80], [14, 80]])); for (const r of [22, 40]) stroke(SPICE, 8, () => ctx.arc(68, 64, r, -0.8, 0.8)); },
  dune_mute: () => { shape(STEEL, poly([[14, 48], [34, 48], [66, 18], [66, 110], [34, 80], [14, 80]])); line(RED, 10, [80, 48], [112, 80]); line(RED, 10, [112, 48], [80, 80]); },
  dune_lens: () => { line(BRONZE, 16, [76, 76], [108, 108]); shape(SAND, circle(52, 52, 40)); shape(BLUE, circle(52, 52, 27), 3); },
  dune_save: () => { shape(BRONZE, poly([[16, 16], [94, 16], [112, 34], [112, 112], [16, 112]])); shape(STEEL, rect(36, 16, 48, 34), 4); shape(SAND, rect(32, 66, 64, 46), 4); },
  dune_globe: () => { shape(SPICE, circle(64, 64, 52)); for (const y of [44, 68, 90]) stroke(SAND, 7, () => { ctx.moveTo(24, y); ctx.quadraticCurveTo(48, y - 18, 72, y); ctx.quadraticCurveTo(90, y + 10, 104, y - 6); }); },
  dune_sleep: () => { shape(BLUE, circle(64, 64, 54)); label("Zz", 56, 68); },
  dune_beetle: () => { for (const y of [50, 70, 90]) line(BRONZE, 5, [18, y - 10], [64, y], [110, y - 10]); shape(GREEN, () => ctx.ellipse(64, 74, 30, 40, 0, 0, Math.PI * 2)); shape(BRONZE, circle(64, 30, 16), 5); line([INK, INK], 2, [64, 46], [64, 112]); },
  dune_cactus: () => { stroke(GREEN, 24, () => { ctx.moveTo(64, 112); ctx.lineTo(64, 26); }); stroke(GREEN, 14, () => { ctx.moveTo(30, 40); ctx.lineTo(30, 66); ctx.lineTo(60, 70); }); stroke(GREEN, 14, () => { ctx.moveTo(98, 30); ctx.lineTo(98, 54); ctx.lineTo(68, 60); }); },
  dune_screen: () => { shape(BRONZE, rect(12, 18, 104, 74)); shape(BLUE, rect(24, 30, 80, 50), 3); shape(SAND, poly([[48, 92], [80, 92], [90, 114], [38, 114]]), 5); },
  dune_pause: () => { disc(SPICE); shape(["#fff", "#fff"], rect(46, 44, 12, 40), 0); shape(["#fff", "#fff"], rect(70, 44, 12, 40), 0); },
  dune_skip: () => { disc(SPICE); shape(["#fff", "#fff"], poly([[40, 42], [62, 64], [40, 86]]), 0); shape(["#fff", "#fff"], poly([[62, 42], [84, 64], [62, 86]]), 0); shape(["#fff", "#fff"], rect(84, 42, 8, 44), 0); },
  dune_moon: () => { shape(SAND, () => { ctx.arc(64, 64, 52, 0.45, Math.PI * 1.75); ctx.quadraticCurveTo(52, 68, 111, 87); }); shape(STEEL, circle(98, 30, 14), 4); },
  dune_hand: () => { shape(SAND, () => { ctx.moveTo(40, 116); ctx.lineTo(22, 70); ctx.lineTo(36, 64); ctx.lineTo(46, 80); ctx.lineTo(44, 24); ctx.lineTo(58, 22); ctx.lineTo(62, 58); ctx.lineTo(66, 12); ctx.lineTo(80, 14); ctx.lineTo(80, 60); ctx.lineTo(90, 24); ctx.lineTo(103, 28); ctx.lineTo(96, 90); ctx.lineTo(86, 116); ctx.closePath(); }, 6); },
  dune_probe: () => { line(STEEL, 10, [34, 94], [64, 64]); shape(SAND, () => { ctx.arc(70, 56, 42, -Math.PI * 0.75, Math.PI * 0.25); ctx.closePath(); }); shape(SPICE, circle(96, 30, 10), 4); shape(BRONZE, poly([[20, 116], [36, 86], [56, 116]]), 5); },
  dune_android: () => { line(STEEL, 6, [64, 14], [64, 34]); shape(SPICE, circle(64, 14, 8), 4); shape(STEEL, rect(22, 34, 84, 74)); shape(BLUE, circle(46, 64, 11), 3); shape(BLUE, circle(82, 64, 11), 3); line([INK, INK], 3, [46, 90], [82, 90]); },
  dune_pact: () => { shape(BLUE, poly([[8, 40], [34, 30], [74, 70], [58, 88], [8, 82]])); shape(SAND, poly([[120, 40], [94, 30], [46, 66], [66, 92], [82, 84], [96, 92], [120, 80]])); },
  dune_boot: () => { shape(BRONZE, poly([[36, 12], [78, 12], [78, 68], [112, 82], [112, 106], [36, 106]])); shape(SAND, rect(30, 104, 88, 14), 5); line(SAND, 4, [44, 32], [70, 32]); },
  dune_plug: () => { line(BRONZE, 10, [64, 92], [64, 116]); line(STEEL, 10, [48, 12], [48, 40]); line(STEEL, 10, [80, 12], [80, 40]); shape(SAND, () => { ctx.moveTo(28, 40); ctx.lineTo(100, 40); ctx.lineTo(96, 68); ctx.quadraticCurveTo(64, 108, 32, 68); ctx.closePath(); }); },
  dune_vault: () => { for (const [y, c] of [[14, SAND], [48, BRONZE], [82, SAND]]) { shape(c, rect(18, y, 92, 30), 5); shape([INK, INK], circle(36, y + 15, 6), 0); line([INK, INK], 2, [60, y + 15], [92, y + 15]); } },
  dune_gift: () => { shape(SPICE, rect(20, 52, 88, 62)); shape(SPICE, rect(12, 34, 104, 22), 5); line(SAND, 14, [64, 36], [64, 112]); stroke(SAND, 9, () => { ctx.moveTo(64, 34); ctx.bezierCurveTo(20, 0, 24, 40, 64, 34); ctx.bezierCurveTo(108, 40, 112, 0, 64, 34); }); },
  dune_headset: () => { stroke(STEEL, 12, () => ctx.arc(64, 68, 44, Math.PI, 0)); shape(SPICE, rect(12, 66, 26, 42), 6); shape(SPICE, rect(90, 66, 26, 42), 6); },
  dune_book: () => { shape(BRONZE, rect(24, 12, 82, 104)); shape(SAND, rect(36, 100, 70, 12), 3); line(SAND, 4, [42, 16], [42, 96]); shape(SAND, star(74, 54, 24, 9, 4), 3); },
  dune_pack: () => { stroke(BRONZE, 10, () => ctx.arc(64, 34, 22, Math.PI, 0)); shape(BRONZE, rect(24, 34, 80, 82)); shape(SAND, rect(38, 70, 52, 36), 4); line(SAND, 4, [40, 52], [88, 52]); },
  dune_receipt: () => { shape(SAND, poly([[28, 10], [100, 10], [100, 116], [88, 106], [76, 116], [64, 106], [52, 116], [40, 106], [28, 116]])); for (const y of [34, 54, 74]) line([INK, INK], 3, [44, y], [84, y]); },
  dune_door: () => { shape(BRONZE, () => { ctx.moveTo(26, 116); ctx.lineTo(26, 50); ctx.arc(64, 50, 38, Math.PI, 0); ctx.lineTo(102, 116); ctx.closePath(); }); shape(SAND, circle(86, 78, 8), 4); line([INK, INK], 2, [64, 16], [64, 114]); },
  dune_aid: () => disc(RED, "SOS", 30),
  dune_hawk: () => { shape(SAND, () => { ctx.moveTo(64, 36); ctx.quadraticCurveTo(100, 8, 122, 22); ctx.quadraticCurveTo(108, 34, 116, 46); ctx.quadraticCurveTo(96, 46, 100, 62); ctx.quadraticCurveTo(84, 58, 74, 68); ctx.lineTo(82, 108); ctx.lineTo(64, 94); ctx.lineTo(46, 108); ctx.lineTo(54, 68); ctx.quadraticCurveTo(44, 58, 28, 62); ctx.quadraticCurveTo(32, 46, 12, 46); ctx.quadraticCurveTo(20, 34, 6, 22); ctx.quadraticCurveTo(28, 8, 64, 36); }, 5); shape(BRONZE, circle(64, 34, 15), 5); },
  dune_serpent: () => { stroke(GREEN, 18, () => { ctx.moveTo(22, 108); ctx.bezierCurveTo(120, 112, 100, 76, 60, 74); ctx.bezierCurveTo(16, 70, 26, 28, 70, 32); }); shape(GREEN, () => ctx.ellipse(86, 34, 24, 17, 0, 0, Math.PI * 2), 6); shape([INK, INK], circle(92, 28, 5), 0); line(RED, 4, [108, 36], [122, 44]); },
  dune_ice: () => { shape(BLUE, poly([[64, 10], [112, 38], [112, 90], [64, 118], [16, 90], [16, 38]])); line(STEEL, 4, [16, 38], [64, 66], [112, 38]); line(STEEL, 4, [64, 66], [64, 118]); },
  dune_skull: () => { shape(STEEL, () => { ctx.arc(64, 54, 44, Math.PI * 0.8, Math.PI * 0.2); ctx.lineTo(90, 112); ctx.lineTo(38, 112); ctx.closePath(); }); shape([INK, INK], circle(46, 56, 13), 0); shape([INK, INK], circle(82, 56, 13), 0); shape([INK, INK], poly([[64, 70], [72, 86], [56, 86]]), 0); },
  dune_broom: () => { line(BRONZE, 12, [104, 16], [60, 66]); shape(SAND, poly([[44, 56], [78, 88], [52, 118], [10, 92]])); line(BRONZE, 4, [34, 82], [52, 100]); },
  dune_medal: () => { shape(SPICE, poly([[34, 10], [58, 10], [70, 52], [50, 58]]), 6); shape(SPICE, poly([[94, 10], [70, 10], [58, 52], [78, 58]]), 6); shape(SAND, circle(64, 80, 36)); shape(SPICE, star(64, 80, 24, 10, 5), 3); },
  dune_flask: () => { shape(STEEL, () => { ctx.moveTo(48, 12); ctx.lineTo(80, 12); ctx.lineTo(80, 46); ctx.lineTo(108, 102); ctx.quadraticCurveTo(108, 118, 90, 118); ctx.lineTo(38, 118); ctx.quadraticCurveTo(20, 118, 20, 102); ctx.lineTo(48, 46); ctx.closePath(); }); shape(SPICE, poly([[40, 80], [88, 80], [100, 106], [28, 106]]), 0); },
  dune_buggy: () => { shape(SPICE, poly([[10, 82], [24, 54], [44, 54], [60, 32], [90, 32], [102, 56], [118, 62], [118, 82]])); shape(BLUE, poly([[64, 40], [86, 40], [94, 56], [54, 56]]), 3); for (const x of [34, 96]) { shape(["#4a4e58", "#121318"], circle(x, 90, 20), 5); shape(STEEL, circle(x, 90, 7), 0); } },
  dune_thumb_up: () => { shape(BLUE, rect(12, 58, 24, 56)); shape(SAND, () => { ctx.moveTo(44, 60); ctx.lineTo(66, 12); ctx.quadraticCurveTo(86, 12, 76, 52); ctx.lineTo(112, 52); ctx.quadraticCurveTo(122, 64, 110, 72); ctx.quadraticCurveTo(118, 86, 104, 90); ctx.quadraticCurveTo(108, 104, 94, 108); ctx.lineTo(44, 108); ctx.closePath(); }); },
  dune_thumb_down: () => { ctx.save(); ctx.translate(0, 128); ctx.scale(1, -1); EMOJIS.dune_thumb_up(); ctx.restore(); },
  dune_bit: () => shape(BLUE, poly([[64, 26], [102, 64], [64, 102], [26, 64]])),
  dune_minus: () => { disc(RED); shape(["#fff", "#fff"], rect(40, 58, 48, 12), 0); },
  dune_plus: () => { disc(GREEN); shape(["#fff", "#fff"], rect(40, 58, 48, 12), 0); shape(["#fff", "#fff"], rect(58, 40, 12, 48), 0); },
  dune_trash: () => { shape(STEEL, poly([[30, 38], [98, 38], [90, 116], [38, 116]])); shape(BRONZE, rect(20, 24, 88, 16), 5); shape(BRONZE, rect(48, 10, 32, 14), 4); for (const x of [50, 64, 78]) line([INK, INK], 3, [x, 54], [x, 100]); },
  dune_tree: () => { shape(BRONZE, rect(56, 88, 16, 28), 5); shape(GREEN, poly([[64, 8], [94, 48], [80, 48], [106, 78], [88, 78], [116, 104], [12, 104], [40, 78], [22, 78], [48, 48], [34, 48]]), 5); shape(SAND, star(64, 16, 14, 6, 4), 3); },
  dune_water: () => { shape(BLUE, () => { ctx.moveTo(64, 10); ctx.quadraticCurveTo(108, 66, 104, 82); ctx.arc(64, 80, 40, 0.05, Math.PI - 0.05); ctx.quadraticCurveTo(20, 66, 64, 10); }); shape(["#fff", "#dff4ff"], circle(48, 82, 9), 0); },
  dune_jar: () => { shape(BRONZE, rect(36, 12, 56, 18), 5); shape(SAND, () => { ctx.moveTo(34, 32); ctx.lineTo(94, 32); ctx.quadraticCurveTo(116, 70, 94, 114); ctx.lineTo(34, 114); ctx.quadraticCurveTo(12, 70, 34, 32); }); shape(SPICE, star(64, 74, 24, 12, 6), 3); },
  dune_quill: () => { shape(SAND, () => { ctx.moveTo(112, 12); ctx.quadraticCurveTo(50, 20, 34, 92); ctx.quadraticCurveTo(100, 82, 112, 12); }); line(BRONZE, 8, [16, 116], [80, 42]); },
  dune_cup: () => { stroke(BRONZE, 10, () => ctx.arc(94, 66, 18, -1.4, 1.4)); shape(SAND, () => { ctx.moveTo(22, 44); ctx.lineTo(96, 44); ctx.quadraticCurveTo(92, 108, 60, 108); ctx.quadraticCurveTo(26, 108, 22, 44); }); for (const x of [44, 68]) stroke(STEEL, 5, () => { ctx.moveTo(x, 32); ctx.quadraticCurveTo(x + 10, 22, x, 10); }); },
  dune_calendar: () => { shape(SAND, rect(16, 24, 96, 92)); shape(SPICE, rect(16, 24, 96, 28), 5); line(STEEL, 8, [40, 12], [40, 34]); line(STEEL, 8, [88, 12], [88, 34]); for (const x of [34, 58, 82]) for (const y of [64, 88]) shape(BRONZE, rect(x, y, 14, 14), 2); },
  dune_blocked: () => { stroke(RED, 16, () => { ctx.arc(64, 64, 44, 0, Math.PI * 2); ctx.moveTo(34, 34); ctx.lineTo(94, 94); }); },
  dune_thread: () => { shape(BRONZE, rect(28, 14, 72, 16), 5); shape(BRONZE, rect(28, 98, 72, 16), 5); shape(SPICE, rect(40, 30, 48, 68), 4); for (const y of [46, 62, 78]) line(SAND, 4, [40, y + 8], [88, y - 8]); },
  dune_dice: () => { shape(SAND, rect(20, 20, 88, 88)); for (const [x, y] of [[42, 42], [86, 42], [64, 64], [42, 86], [86, 86]]) shape([INK, INK], circle(x, y, 8), 0); },
  dune_question: () => disc(BLUE, "?"),
  dune_info: () => disc(BLUE, "i"),
  dune_mail: () => { shape(SAND, rect(12, 30, 104, 72)); line(BRONZE, 7, [16, 34], [64, 74], [112, 34]); shape(SPICE, circle(64, 76, 13), 4); },
  dune_mind: () => { shape(SPICE, () => { ctx.arc(46, 54, 30, 0, Math.PI * 2); ctx.arc(82, 54, 30, 0, Math.PI * 2); ctx.arc(64, 80, 30, 0, Math.PI * 2); }, 5); line(SAND, 4, [64, 32], [52, 56], [74, 70], [62, 100]); },
  dune_scorpion: () => { for (const x of [42, 64, 86]) line(BRONZE, 5, [x, 78], [x - 12, 110]); stroke(SPICE, 14, () => { ctx.moveTo(34, 82); ctx.bezierCurveTo(120, 100, 122, 26, 76, 26); }); shape(RED, poly([[78, 14], [56, 28], [80, 40]]), 4); shape(SPICE, () => ctx.ellipse(50, 80, 28, 20, 0, 0, Math.PI * 2), 6); shape(SPICE, circle(18, 62, 12), 5); shape(SPICE, circle(30, 110, 10), 5); },
  dune_sprout: () => { line(GREEN, 9, [64, 108], [64, 52]); shape(GREEN, () => { ctx.moveTo(62, 62); ctx.quadraticCurveTo(14, 62, 16, 22); ctx.quadraticCurveTo(62, 22, 62, 62); }, 5); shape(GREEN, () => { ctx.moveTo(66, 52); ctx.quadraticCurveTo(66, 14, 112, 14); ctx.quadraticCurveTo(114, 52, 66, 52); }, 5); shape(SAND, () => { ctx.moveTo(18, 116); ctx.quadraticCurveTo(64, 92, 110, 116); ctx.closePath(); }, 5); },
  dune_pointer: () => shape(SAND, poly([[30, 10], [104, 74], [72, 78], [90, 112], [70, 120], [54, 86], [30, 108]])),
  dune_trade: () => { line(SAND, 14, [20, 42], [94, 42]); shape(SAND, poly([[84, 18], [118, 42], [84, 66]]), 5); line(SPICE, 14, [34, 90], [108, 90]); shape(SPICE, poly([[44, 66], [10, 90], [44, 114]]), 5); },
  dune_fall: () => { line(STEEL, 8, [16, 16], [16, 112], [116, 112]); line(RED, 12, [28, 32], [56, 62], [74, 50], [108, 90]); },
  dune_alarm: () => { shape(RED, () => { ctx.moveTo(28, 92); ctx.lineTo(28, 58); ctx.arc(64, 58, 36, Math.PI, 0); ctx.lineTo(100, 92); ctx.closePath(); }); shape(BRONZE, rect(16, 92, 96, 22), 5); line(SAND, 7, [64, 4], [64, 12]); line(SAND, 7, [14, 26], [22, 34]); line(SAND, 7, [114, 26], [106, 34]); },
  dune_house: () => { shape(SAND, () => { ctx.moveTo(14, 112); ctx.lineTo(14, 68); ctx.quadraticCurveTo(64, 0, 114, 68); ctx.lineTo(114, 112); ctx.closePath(); }); shape(BRONZE, rect(50, 74, 28, 38), 4); shape(BLUE, circle(64, 48, 9), 3); },
  dune_blade: () => blade(),
  dune_gem: () => { shape(BLUE, poly([[34, 20], [94, 20], [118, 50], [64, 112], [10, 50]])); line(STEEL, 4, [10, 50], [118, 50]); line(STEEL, 4, [44, 50], [64, 108], [84, 50]); },
  dune_flag: () => { line(STEEL, 10, [28, 14], [28, 116]); shape(SPICE, () => { ctx.moveTo(34, 18); ctx.quadraticCurveTo(70, 4, 112, 24); ctx.lineTo(98, 48); ctx.lineTo(112, 72); ctx.quadraticCurveTo(70, 56, 34, 70); ctx.closePath(); }, 5); },
  dune_key: () => { line(SAND, 14, [52, 76], [110, 18]); line(SAND, 12, [92, 36], [108, 52]); stroke(SAND, 16, () => ctx.arc(38, 90, 20, 0, Math.PI * 2)); },
  dune_eye: () => { shape(SAND, () => { ctx.moveTo(6, 64); ctx.quadraticCurveTo(64, 8, 122, 64); ctx.quadraticCurveTo(64, 120, 6, 64); }); shape(BLUE, circle(64, 64, 24), 4); shape(["#0b2f66", "#0b2f66"], circle(64, 64, 11), 0); },
  dune_heart: () => shape(RED, () => { ctx.moveTo(64, 112); ctx.bezierCurveTo(-18, 62, 22, -2, 64, 40); ctx.bezierCurveTo(106, -2, 146, 62, 64, 112); }),
  dune_unlock: () => { stroke(STEEL, 12, () => { ctx.moveTo(62, 60); ctx.lineTo(62, 36); ctx.arc(84, 36, 22, Math.PI, 0); ctx.lineTo(106, 46); }); shape(SAND, rect(16, 58, 76, 56)); shape([INK, INK], circle(54, 82, 8), 0); },
  // Numbered steps: a bold white numeral on a spice seal.
  ...Object.fromEntries(Array.from({ length: 11 }, (_, n) => [`dune_num_${n}`, () => disc(SPICE, String(n), n > 9 ? 46 : 62)])),
  // Progress bar cells sit edge to edge, so a row of them reads as one gauge.
  dune_bar_full: () => shape(SPICE, rect(14, 24, 100, 80), 7),
  dune_bar_empty: () => shape(["#565a66", "#343741"], rect(14, 24, 100, 80), 7),
  dune_up: () => shape(GREEN, poly([[64, 20], [114, 104], [14, 104]])),
  dune_down: () => shape(RED, poly([[64, 108], [14, 24], [114, 24]])),
  dune_dot: () => shape(SAND, rect(44, 44, 40, 40), 6),
  dune_play: () => { disc(SPICE); shape(["#fff", "#fff"], poly([[50, 40], [92, 64], [50, 88]]), 0); },
  dune_undo: () => { stroke(SAND, 14, () => ctx.arc(64, 70, 36, -Math.PI * 0.95, Math.PI * 0.6)); shape(SAND, poly([[8, 56], [52, 56], [28, 94]]), 5); },
  dune_swap: () => { line(SAND, 14, [30, 64], [98, 64]); shape(SAND, poly([[8, 64], [44, 34], [44, 94]]), 5); shape(SAND, poly([[120, 64], [84, 34], [84, 94]]), 5); },
  dune_clock_1: dial(1, 0), dune_clock_1_30: dial(1, 30),
  dune_clock_2: dial(2, 0), dune_clock_2_30: dial(2, 30),
  dune_clock_3: dial(3, 0), dune_clock_3_30: dial(3, 30),
  dune_clock_4: dial(4, 0), dune_clock_4_30: dial(4, 30),
  dune_clock_5: dial(5, 0), dune_clock_5_30: dial(5, 30),
  dune_clock_6: dial(6, 0), dune_clock_6_30: dial(6, 30),
  dune_clock_7: dial(7, 0), dune_clock_7_30: dial(7, 30),
  dune_clock_8: dial(8, 0), dune_clock_8_30: dial(8, 30),
  dune_clock_9: dial(9, 0), dune_clock_9_30: dial(9, 30),
  dune_clock_10: dial(10, 0), dune_clock_10_30: dial(10, 30),
  dune_clock_11: dial(11, 0), dune_clock_11_30: dial(11, 30),
  dune_clock_12: dial(12, 0), dune_clock_12_30: dial(12, 30),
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
  const canvas = createCanvas(12 * 150, Math.ceil(names.length / 12) * 170 + 20);
  const draw = canvas.getContext("2d");
  draw.fillStyle = "#313338";
  draw.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, name] of names.entries()) {
    const image = await loadImage(path.join(out, `${name}.png`));
    const x = (i % 12) * 150 + 11;
    const y = Math.floor(i / 12) * 170 + 8;
    draw.drawImage(image, x, y);
    draw.fillStyle = "#ddd";
    draw.font = "14px sans-serif";
    draw.fillText(name, x, y + 150);
    draw.drawImage(image, i * 30 + 6, canvas.height - 36, 24, 24);
  }
  fs.writeFileSync(sheet, canvas.toBuffer("image/png"));
}
process.stdout.write(`Drew ${Object.keys(EMOJIS).length} emoji.\n`);
