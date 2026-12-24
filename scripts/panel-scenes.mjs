// One emblem per panel, drawn on the right of the banner where no text is overlaid. Each is drawn around (0, 0)
// inside roughly 300 x 300, so `generate-panel-artwork.mjs` only has to place it.
const TAU = Math.PI * 2;

export const GOLD = "#ffd27a";
const DARK = "rgba(20, 13, 9, 0.88)";
const LIGHT = "#fff0cc";
const RED = "#ff7a4d";
const BLUE = "#8fd8ff";

function paint(c, fill = DARK, stroke = GOLD, width = 7) {
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.lineWidth = width; c.strokeStyle = stroke; c.stroke(); }
}
function poly(c, points, fill, stroke, width, closed = true) {
  c.beginPath();
  points.forEach(([x, y], index) => c[index ? "lineTo" : "moveTo"](x, y));
  if (closed) c.closePath();
  paint(c, closed ? fill : null, stroke, width);
}
const line = (c, points, colour = GOLD, width = 7) => poly(c, points, null, colour, width, false);
function circle(c, x, y, r, fill, stroke, width) {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  paint(c, fill, stroke, width);
}
function arc(c, x, y, r, from, to, colour = GOLD, width = 7) {
  c.beginPath();
  c.arc(x, y, r, from, to);
  paint(c, null, colour, width);
}
function box(c, x, y, w, h, fill, stroke, width, radius = 8) {
  c.beginPath();
  c.moveTo(x + radius, y);
  c.arcTo(x + w, y, x + w, y + h, radius);
  c.arcTo(x + w, y + h, x, y + h, radius);
  c.arcTo(x, y + h, x, y, radius);
  c.arcTo(x, y, x + w, y, radius);
  c.closePath();
  paint(c, fill, stroke, width);
}
function star(c, x, y, outer, inner, points, fill = GOLD, stroke = null) {
  poly(c, Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    return [x + Math.cos(a) * r, y + Math.sin(a) * r];
  }), fill, stroke, 5);
}
function person(c, x, y, s, colour = GOLD) {
  circle(c, x, y - 46 * s, 22 * s, DARK, colour, 6);
  c.beginPath();
  c.arc(x, y + 34 * s, 46 * s, Math.PI, TAU);
  c.closePath();
  paint(c, DARK, colour, 6);
}
function gear(c, x, y, r, teeth = 10) {
  poly(c, Array.from({ length: teeth * 4 }, (_, i) => {
    const radius = i % 4 < 2 ? r : r * 0.78;
    const a = (i * TAU) / (teeth * 4);
    return [x + Math.cos(a) * radius, y + Math.sin(a) * radius];
  }), DARK, GOLD, 6);
  circle(c, x, y, r * 0.32, null, GOLD, 6);
}
function shield(c, s = 1) {
  poly(c, [[0, -120 * s], [100 * s, -80 * s], [85 * s, 45 * s], [0, 125 * s], [-85 * s, 45 * s], [-100 * s, -80 * s]], DARK, GOLD, 8);
}
function thopter(c, s = 1) {
  for (const side of [-1, 1]) {
    poly(c, [[side * 20 * s, -10 * s], [side * 165 * s, -62 * s], [side * 150 * s, -36 * s], [side * 24 * s, 6 * s]], DARK, GOLD, 5);
    poly(c, [[side * 20 * s, 10 * s], [side * 155 * s, 40 * s], [side * 128 * s, 56 * s], [side * 18 * s, 24 * s]], DARK, GOLD, 5);
  }
  poly(c, [[0, -52 * s], [30 * s, -12 * s], [18 * s, 40 * s], [0, 96 * s], [-18 * s, 40 * s], [-30 * s, -12 * s]], DARK, GOLD, 7);
  circle(c, 0, -14 * s, 11 * s, BLUE, null);
}
function coins(c, x, base, count) {
  for (let i = 0; i < count; i += 1) {
    c.beginPath();
    c.ellipse(x, base - i * 24, 52, 17, 0, 0, TAU);
    paint(c, DARK, GOLD, 6);
  }
}

export const SCENES = {
  achievements(c) {
    poly(c, [[-72, -105], [72, -105], [60, -10], [22, 28], [-22, 28], [-60, -10]], DARK, GOLD, 8);
    for (const side of [-1, 1]) arc(c, side * 74, -65, 34, side > 0 ? -1.5 : 1.6, side > 0 ? 1.7 : 4.7);
    box(c, -18, 30, 36, 52, DARK, GOLD, 6);
    box(c, -66, 82, 132, 30, DARK, GOLD, 6);
    star(c, 0, -55, 34, 15, 5);
  },
  advent(c) {
    for (const [w, y] of [[66, -40], [96, 20], [128, 82]]) poly(c, [[0, y - 90], [w, y], [-w, y]], "rgba(26, 62, 40, 0.95)", GOLD, 6);
    box(c, -18, 84, 36, 34, DARK, GOLD, 5);
    star(c, 0, -138, 26, 11, 5, LIGHT);
    for (const [x, y, colour] of [[-24, -55, RED], [30, -12, BLUE], [-52, 4, LIGHT], [8, 32, RED], [66, 66, LIGHT], [-70, 68, BLUE]]) circle(c, x, y, 10, colour, null);
  },
  backups(c) {
    for (const y of [-100, -20, 60]) {
      box(c, -115, y, 230, 66, DARK, GOLD, 7, 14);
      circle(c, -76, y + 33, 11, BLUE, null);
      line(c, [[-30, y + 33], [78, y + 33]], GOLD, 8);
    }
  },
  restore(c) {
    arc(c, 0, 0, 112, -0.6, 4.4, GOLD, 16);
    poly(c, [[-58, -130], [-12, -98], [-68, -68]], GOLD, null);
    line(c, [[0, -62], [0, 6], [46, 34]], LIGHT, 12);
  },
  blueprint(c) {
    for (let i = -3; i <= 3; i += 1) {
      line(c, [[i * 44, -130], [i * 44, 130]], "rgba(143, 216, 255, 0.3)", 2);
      line(c, [[-140, i * 40], [140, i * 40]], "rgba(143, 216, 255, 0.3)", 2);
    }
    poly(c, [[-96, -20], [0, -100], [96, -20], [96, 90], [-96, 90]], "rgba(20, 40, 56, 0.7)", BLUE, 7);
    line(c, [[-30, 90], [-30, 26], [30, 26], [30, 90]], BLUE, 6);
    line(c, [[-96, -20], [96, -20]], BLUE, 4);
  },
  "base-import"(c) {
    for (const [x, y] of [[-112, 40], [-36, 40], [40, 40], [-74, -34], [2, -34]]) box(c, x, y, 70, 68, DARK, GOLD, 6);
    box(c, -36, -138, 70, 68, "rgba(20, 40, 56, 0.8)", BLUE, 6);
    line(c, [[-1, -62], [-1, -44]], BLUE, 9);
    poly(c, [[-20, -52], [18, -52], [-1, -32]], BLUE, null);
  },
  "bot-control"(c) {
    circle(c, 0, 0, 122, DARK, GOLD, 8);
    for (let i = 0; i < 24; i += 1) {
      const a = (i * TAU) / 24;
      line(c, [[Math.cos(a) * 96, Math.sin(a) * 96], [Math.cos(a) * 110, Math.sin(a) * 110]], GOLD, 4);
    }
    arc(c, 0, 0, 66, -1.1, 4.3, LIGHT, 14);
    line(c, [[0, -88], [0, -28]], LIGHT, 14);
  },
  "bot-info"(c) {
    c.beginPath();
    c.moveTo(-145, 0);
    c.quadraticCurveTo(0, -130, 145, 0);
    c.quadraticCurveTo(0, 130, -145, 0);
    paint(c, DARK, GOLD, 8);
    circle(c, 0, 0, 54, "#173a52", BLUE, 8);
    circle(c, 0, 0, 22, BLUE, null);
    circle(c, -14, -14, 8, LIGHT, null);
  },
  chat(c) {
    box(c, -135, -100, 180, 118, DARK, GOLD, 7, 30);
    poly(c, [[-100, 16], [-112, 66], [-52, 18]], DARK, GOLD, 6);
    box(c, -30, -20, 172, 108, DARK, BLUE, 7, 30);
    poly(c, [[92, 86], [112, 130], [46, 88]], DARK, BLUE, 6);
    for (const x of [18, 56, 94]) circle(c, x, 34, 9, BLUE, null);
    line(c, [[-100, -62], [10, -62]]);
  },
  faq(c) {
    circle(c, 0, 0, 122, DARK, GOLD, 8);
    arc(c, 0, -34, 42, Math.PI, Math.PI * 2.4, LIGHT, 22);
    line(c, [[14, 6], [0, 22], [0, 40]], LIGHT, 22);
    circle(c, 0, 78, 14, LIGHT, null);
  },
  giveaway(c) {
    box(c, -100, -30, 200, 140, DARK, GOLD, 8);
    box(c, -118, -72, 236, 46, DARK, GOLD, 8);
    box(c, -18, -72, 36, 182, RED, null, 0, 2);
    for (const side of [-1, 1]) {
      c.beginPath();
      c.ellipse(side * 40, -102, 42, 24, side * 0.5, 0, TAU);
      paint(c, null, RED, 12);
    }
  },
  goodbye(c) {
    person(c, 40, 20, 1.2);
    for (let i = 0; i < 5; i += 1) {
      c.beginPath();
      c.ellipse(-30 - i * 30, 90 + (i % 2) * 20, 13 - i, 7, 0.2, 0, TAU);
      paint(c, GOLD, null);
    }
    line(c, [[96, -20], [142, -20]], LIGHT, 10);
    poly(c, [[136, -40], [166, -20], [136, 0]], LIGHT, null);
  },
  help(c) {
    circle(c, 0, 0, 122, DARK, GOLD, 8);
    circle(c, 0, 0, 100, null, GOLD, 3);
    poly(c, [[0, -92], [24, 0], [-24, 0]], RED, GOLD, 4);
    poly(c, [[0, 92], [24, 0], [-24, 0]], LIGHT, GOLD, 4);
    circle(c, 0, 0, 13, DARK, GOLD, 6);
    star(c, 0, 0, 76, 14, 4, "rgba(255, 210, 122, 0.35)");
  },
  market(c) {
    for (const x of [-112, 112]) line(c, [[x, -50], [x, 110]], GOLD, 12);
    for (let i = 0; i < 6; i += 1) {
      const x = -135 + i * 45;
      poly(c, [[x, -100], [x + 45, -100], [x + 45, -50], [x + 22, -28], [x, -50]], i % 2 ? DARK : "#8c3b1f", GOLD, 5);
    }
    box(c, -135, 48, 270, 40, DARK, GOLD, 7);
    for (const [x, colour] of [[-66, BLUE], [0, GOLD], [66, RED]]) circle(c, x, 24, 22, colour, DARK, 5);
  },
  "trade-rates"(c) {
    line(c, [[0, -110], [0, 100]], GOLD, 12);
    line(c, [[-112, -68], [112, -96]], GOLD, 10);
    box(c, -60, 100, 120, 24, DARK, GOLD, 6);
    for (const [x, y] of [[-112, -68], [112, -96]]) {
      line(c, [[x - 46, y + 84], [x, y], [x + 46, y + 84]], GOLD, 4);
      c.beginPath();
      c.arc(x, y + 84, 50, 0, Math.PI);
      c.closePath();
      paint(c, DARK, GOLD, 6);
    }
    circle(c, -112, 6, 14, BLUE, null);
    circle(c, 112, -24, 14, GOLD, null);
  },
  "leaderboard-solaris"(c) {
    coins(c, -88, 100, 4);
    coins(c, 34, 100, 8);
    coins(c, 112, 112, 3);
    star(c, 34, -122, 30, 13, 5, LIGHT);
  },
  "leaderboard-dungeons"(c) {
    c.beginPath();
    c.moveTo(-115, 115);
    c.lineTo(-115, -10);
    c.arc(0, -10, 115, Math.PI, TAU);
    c.lineTo(115, 115);
    c.closePath();
    paint(c, "#3b2616", GOLD, 8);
    c.beginPath();
    c.moveTo(-66, 115);
    c.lineTo(-66, -4);
    c.arc(0, -4, 66, Math.PI, TAU);
    c.lineTo(66, 115);
    c.closePath();
    paint(c, "#0b0705", GOLD, 6);
    for (const x of [-91, 91]) {
      line(c, [[x, 40], [x, 0]], GOLD, 9);
      circle(c, x, -16, 14, RED, null);
    }
    for (const x of [-20, 20]) circle(c, x, 30, 7, BLUE, null);
  },
  "leaderboard-playtime"(c) {
    line(c, [[-90, -120], [90, -120]], GOLD, 14);
    line(c, [[-90, 120], [90, 120]], GOLD, 14);
    poly(c, [[-72, -112], [72, -112], [12, 0], [72, 112], [-72, 112], [-12, 0]], DARK, GOLD, 7);
    poly(c, [[-40, -62], [40, -62], [0, -8]], GOLD, null);
    poly(c, [[-58, 108], [0, 54], [58, 108]], GOLD, null);
    line(c, [[0, -6], [0, 60]], GOLD, 4);
  },
  "leaderboard-pvp"(c) {
    for (const side of [-1, 1]) {
      c.save();
      c.rotate(side * 0.72);
      poly(c, [[0, -145], [15, -112], [12, 52], [-12, 52], [-15, -112]], "#3a3f4a", LIGHT, 6);
      box(c, -42, 52, 84, 18, DARK, GOLD, 6);
      box(c, -10, 70, 20, 52, DARK, GOLD, 6);
      circle(c, 0, 132, 12, GOLD, null);
      c.restore();
    }
  },
  "leaderboard-ice"(c) {
    for (const [x, h, w] of [[-72, 150, 38], [62, 130, 34], [0, 236, 52]]) {
      const top = 110 - h;
      poly(c, [[x - w, 110], [x - w, top + 40], [x, top], [x + w, top + 40], [x + w, 110]], "rgba(40, 92, 128, 0.9)", BLUE, 7);
      line(c, [[x, top], [x, 110]], BLUE, 3);
    }
    line(c, [[-130, 112], [130, 112]], BLUE, 8);
  },
  "leaderboard-builders"(c) {
    box(c, -130, 10, 90, 100, DARK, GOLD, 7);
    box(c, -40, -60, 80, 170, DARK, GOLD, 7);
    box(c, 40, -15, 90, 125, DARK, GOLD, 7);
    poly(c, [[-48, -60], [0, -120], [48, -60]], DARK, GOLD, 7);
    for (const [x, y] of [[-102, 36], [-22, -34], [8, -34], [-22, 8], [8, 8], [62, 14], [96, 14]]) box(c, x, y, 16, 22, LIGHT, null, 0, 3);
    line(c, [[0, -120], [0, -146], [30, -136], [0, -128]], GOLD, 5);
  },
  "hall-of-fame"(c) {
    box(c, -46, -26, 92, 136, DARK, GOLD, 7);
    box(c, -130, 26, 84, 84, DARK, GOLD, 7);
    box(c, 46, 52, 84, 58, DARK, GOLD, 7);
    star(c, 0, -86, 46, 20, 5);
    star(c, -88, -16, 24, 10, 5, LIGHT);
    star(c, 88, 12, 22, 9, 5, "#d98e4a");
  },
  moderation(c) {
    shield(c);
    c.save();
    c.rotate(-0.7);
    box(c, -58, -62, 116, 46, "#3b2616", LIGHT, 6);
    box(c, -10, -16, 20, 100, "#3b2616", LIGHT, 6);
    c.restore();
  },
  honeypot(c) {
    poly(c, Array.from({ length: 6 }, (_, i) => [Math.cos((i * TAU) / 6) * 128, Math.sin((i * TAU) / 6) * 128]), DARK, GOLD, 9);
    poly(c, [[0, -72], [78, 62], [-78, 62]], "#8c3b1f", LIGHT, 8);
    line(c, [[0, -28], [0, 16]], LIGHT, 15);
    circle(c, 0, 40, 9, LIGHT, null);
  },
  rules(c) {
    for (const x of [-116, 12]) {
      c.beginPath();
      c.moveTo(x, 112);
      c.lineTo(x, -62);
      c.arc(x + 52, -62, 52, Math.PI, TAU);
      c.lineTo(x + 104, 112);
      c.closePath();
      paint(c, "#35261a", GOLD, 7);
      for (let y = -54; y <= 70; y += 30) line(c, [[x + 22, y], [x + 82, y]], LIGHT, 7);
    }
  },
  music(c) {
    c.beginPath();
    c.ellipse(-30, 50, 74, 62, -0.6, 0, TAU);
    paint(c, "#3b2616", GOLD, 8);
    line(c, [[14, 8], [116, -106]], GOLD, 20);
    box(c, 100, -136, 44, 36, DARK, GOLD, 6);
    circle(c, -34, 54, 20, DARK, GOLD, 5);
    line(c, [[-64, 84], [108, -110]], LIGHT, 3);
    line(c, [[-48, 96], [120, -96]], LIGHT, 3);
  },
  "now-playing"(c) {
    [42, 90, 138, 186, 120, 160, 70, 108].forEach((h, i) => box(c, -142 + i * 37, 100 - h, 24, h, i % 2 ? GOLD : RED, null, 0, 8));
    poly(c, [[-26, -134], [34, -102], [-26, -70]], LIGHT, null);
  },
  lyrics(c) {
    box(c, -92, -104, 184, 208, "#3b2a1a", GOLD, 7);
    for (const y of [-116, 116]) box(c, -112, y - 18, 224, 36, DARK, GOLD, 7, 18);
    for (const [y, w] of [[-58, 116], [-24, 86], [10, 126], [44, 70]]) line(c, [[-64, y], [-64 + w, y]], LIGHT, 8);
    circle(c, 52, 54, 17, GOLD, null);
    line(c, [[66, 54], [66, -22], [92, -4]], GOLD, 8);
  },
  voice(c) {
    box(c, -48, -132, 96, 164, DARK, GOLD, 8, 48);
    for (const y of [-88, -54, -20]) line(c, [[-28, y], [28, y]], LIGHT, 7);
    arc(c, 0, -20, 90, 0, Math.PI, GOLD, 10);
    line(c, [[0, 70], [0, 118]], GOLD, 10);
    line(c, [[-52, 118], [52, 118]], GOLD, 10);
  },
  "voice-room"(c) {
    poly(c, [[0, -122], [138, 108], [-138, 108]], DARK, GOLD, 8);
    poly(c, [[0, -30], [48, 108], [-48, 108]], "#c9762c", LIGHT, 6);
    box(c, 62, -112, 62, 52, DARK, BLUE, 6);
    arc(c, 93, -114, 22, Math.PI, TAU, BLUE, 8);
    circle(c, 93, -86, 7, BLUE, null);
  },
  ping(c) {
    for (const r of [44, 82, 122]) circle(c, 0, 0, r, null, GOLD, 5);
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, 122, -1.4, -0.5);
    c.closePath();
    paint(c, "rgba(143, 216, 255, 0.45)", null);
    for (const [x, y] of [[52, -60], [-66, 26], [30, 74]]) circle(c, x, y, 10, BLUE, null);
  },
  "player-link"(c) {
    c.save();
    c.rotate(-0.6);
    box(c, -152, -48, 178, 96, null, GOLD, 22, 48);
    box(c, -26, -48, 178, 96, null, BLUE, 22, 48);
    c.restore();
  },
  players(c) {
    person(c, -96, 40, 1);
    person(c, 96, 40, 1);
    person(c, 0, 26, 1.45, LIGHT);
    circle(c, 56, 70, 17, "#58d68d", DARK, 5);
  },
  "player-admin"(c) {
    person(c, -42, 18, 1.6);
    gear(c, 78, 52, 68);
  },
  profile(c) {
    circle(c, 0, 0, 126, DARK, GOLD, 9);
    circle(c, 0, -26, 45, "#3b2616", LIGHT, 7);
    c.beginPath();
    c.arc(0, 104, 78, Math.PI * 1.08, Math.PI * 1.92);
    paint(c, null, LIGHT, 9);
    line(c, [[-32, -28], [32, -28]], BLUE, 12);
  },
  member(c) {
    box(c, -142, -92, 284, 184, DARK, GOLD, 8, 18);
    person(c, -74, 14, 0.95);
    for (const [y, w] of [[-44, 100], [-8, 76], [28, 92]]) line(c, [[6, y], [6 + w, y]], LIGHT, 10);
    box(c, -142, 56, 284, 16, GOLD, null, 0, 2);
  },
  release(c) {
    thopter(c);
    for (const [x, y, r] of [[-112, -104, 15], [118, -112, 21], [96, 108, 12]]) star(c, x, y, r, r * 0.3, 4, LIGHT);
  },
  updates(c) {
    circle(c, 0, 0, 122, DARK, GOLD, 8);
    line(c, [[0, 66], [0, -52]], LIGHT, 22);
    poly(c, [[-56, -26], [0, -88], [56, -26]], LIGHT, null);
    line(c, [[-58, 88], [58, 88]], GOLD, 12);
  },
  roadmap(c) {
    c.beginPath();
    c.moveTo(-130, 116);
    c.bezierCurveTo(80, 90, -140, -10, 24, -32);
    c.bezierCurveTo(120, -46, 60, -92, 112, -110);
    paint(c, null, LIGHT, 11);
    for (const [x, y] of [[-72, 98], [-22, 4], [112, -110]]) {
      line(c, [[x, y], [x, y - 52]], GOLD, 7);
      poly(c, [[x, y - 52], [x + 42, y - 40], [x, y - 26]], RED, GOLD, 3);
      circle(c, x, y, 11, GOLD, null);
    }
  },
  roles(c) {
    [[-96, "#8c3b1f"], [0, "#1f4f6e"], [96, "#2f5b36"]].forEach(([x, colour], i) => {
      const drop = i === 1 ? 30 : 0;
      poly(c, [[x - 40, -96], [x + 40, -96], [x + 40, 66 + drop], [x, 34 + drop], [x - 40, 66 + drop]], colour, GOLD, 6);
      star(c, x, -40, 22, 9, i + 4, LIGHT);
    });
    line(c, [[-150, -100], [150, -100]], GOLD, 12);
  },
  "server-info"(c) {
    for (const [x, w, h] of [[-138, 52, 112], [-78, 66, 186], [-4, 48, 138], [52, 82, 90]]) {
      box(c, x, 112 - h, w, h, DARK, GOLD, 6, 14);
      for (let y = 112 - h + 24; y < 92; y += 34) line(c, [[x + 14, y], [x + w - 14, y]], LIGHT, 6);
    }
    circle(c, 96, -92, 38, DARK, BLUE, 7);
    line(c, [[96, -96], [96, -72]], BLUE, 10);
    circle(c, 96, -112, 6, BLUE, null);
  },
  "server-settings"(c) {
    box(c, -132, -118, 264, 236, DARK, GOLD, 8, 20);
    [[-62, 40], [0, -46], [62, 14]].forEach(([y, x]) => {
      line(c, [[-96, y], [96, y]], GOLD, 9);
      circle(c, x, y, 21, "#3b2616", LIGHT, 8);
    });
  },
  "server-status"(c) {
    box(c, -142, -104, 284, 184, DARK, GOLD, 8, 18);
    line(c, [[-118, -10], [-60, -10], [-34, -70], [2, 44], [34, -34], [56, -10], [118, -10]], "#58d68d", 10);
    line(c, [[0, 80], [0, 112]], GOLD, 12);
    line(c, [[-62, 114], [62, 114]], GOLD, 12);
  },
  "server-control"(c) {
    box(c, -130, 24, 260, 92, DARK, GOLD, 8, 16);
    for (const [x, lean, colour] of [[-70, -36, RED], [0, 8, GOLD], [70, 38, "#58d68d"]]) {
      line(c, [[x, 30], [x + lean, -76]], GOLD, 13);
      circle(c, x + lean, -92, 23, colour, DARK, 6);
      circle(c, x, 74, 10, colour, null);
    }
  },
  services(c) {
    gear(c, -52, 12, 92, 12);
    gear(c, 72, -62, 58, 9);
    gear(c, 76, 76, 44, 8);
  },
  vps(c) {
    box(c, -100, -130, 200, 256, DARK, GOLD, 8, 16);
    for (const y of [-106, -46, 14, 74]) {
      box(c, -76, y, 152, 40, "#2a1c12", GOLD, 4);
      circle(c, -50, y + 20, 8, "#58d68d", null);
      circle(c, -24, y + 20, 8, BLUE, null);
      for (const x of [16, 34, 52]) line(c, [[x, y + 9], [x, y + 31]], GOLD, 5);
    }
  },
  "staff-application"(c) {
    box(c, -108, -112, 168, 226, "#3b2a1a", GOLD, 7);
    for (const y of [-70, -34, 2, 38]) line(c, [[-78, y], [28, y]], LIGHT, 7);
    c.beginPath();
    c.moveTo(20, 80);
    c.quadraticCurveTo(46, -60, 144, -134);
    c.quadraticCurveTo(128, -10, 48, 40);
    c.closePath();
    paint(c, DARK, BLUE, 7);
    line(c, [[8, 110], [122, -106]], BLUE, 6);
  },
  storm(c) {
    for (const [y, w] of [[-92, 150], [-50, 124], [-8, 96], [34, 68], [74, 40], [108, 18]]) {
      c.beginPath();
      c.ellipse((y % 40) / 3, y, w, 23, 0, 0, TAU);
      paint(c, "rgba(92, 56, 30, 0.9)", GOLD, 6);
    }
    poly(c, [[18, -142], [-30, -40], [4, -40], [-22, 44], [50, -70], [14, -70], [48, -142]], LIGHT, DARK, 5);
  },
  "storm-watch"(c) {
    circle(c, 0, 0, 124, DARK, GOLD, 8);
    c.beginPath();
    for (let i = 0; i <= 160; i += 1) {
      const a = i / 12;
      c[i ? "lineTo" : "moveTo"](Math.cos(a) * i * 0.66, Math.sin(a) * i * 0.66);
    }
    paint(c, null, LIGHT, 11);
    for (const x of [-124, 124]) line(c, [[x, 0], [x * 1.18, 0]], GOLD, 8);
    for (const y of [-124, 124]) line(c, [[0, y], [0, y * 1.14]], GOLD, 8);
  },
  reboot(c) {
    for (const [from, to] of [[-2.7, -0.55], [0.45, 2.6]]) arc(c, 0, 0, 112, from, to, GOLD, 18);
    poly(c, [[70, -92], [124, -46], [62, -34]], GOLD, null);
    poly(c, [[-70, 92], [-124, 46], [-62, 34]], GOLD, null);
    circle(c, 0, 0, 56, DARK, BLUE, 7);
    line(c, [[0, -34], [0, 2], [24, 16]], BLUE, 10);
  },
  wipe(c) {
    for (let row = 0; row < 5; row += 1) for (let column = 0; column < 5; column += 1) {
      const swept = column + row > 4;
      box(c, -130 + column * 54, -130 + row * 54, 44, 44, swept ? "rgba(140, 59, 31, 0.85)" : DARK, swept ? RED : GOLD, 4);
    }
    line(c, [[-150, 150], [150, -150]], LIGHT, 12);
  },
  support(c) {
    circle(c, 0, 0, 122, "#8c3b1f", GOLD, 8);
    circle(c, 0, 0, 56, DARK, GOLD, 8);
    for (let i = 0; i < 4; i += 1) {
      c.save();
      c.rotate(Math.PI / 4 + (i * Math.PI) / 2);
      box(c, -22, -118, 44, 58, LIGHT, null, 0, 4);
      c.restore();
    }
  },
  tickets(c) {
    c.save();
    c.rotate(-0.22);
    box(c, -145, -74, 290, 148, DARK, GOLD, 8, 18);
    for (let y = -62; y <= 62; y += 25) circle(c, 62, y, 5, GOLD, null);
    for (const [y, w] of [[-30, 150], [6, 110], [40, 130]]) line(c, [[-114, y], [-114 + w, y]], LIGHT, 9);
    star(c, 104, 0, 28, 12, 5);
    c.restore();
  },
  "ticket-archive"(c) {
    box(c, -120, -56, 240, 172, DARK, GOLD, 8);
    box(c, -138, -112, 276, 56, "#3b2616", GOLD, 8);
    box(c, -46, -20, 92, 34, null, LIGHT, 7, 17);
    for (const y of [42, 78]) line(c, [[-84, y], [84, y]], GOLD, 5);
  },
  temporary(c) {
    circle(c, 0, 0, 122, DARK, GOLD, 8);
    for (let i = 0; i < 12; i += 1) {
      const a = (i * TAU) / 12;
      line(c, [[Math.cos(a) * 92, Math.sin(a) * 92], [Math.cos(a) * 108, Math.sin(a) * 108]], GOLD, 6);
    }
    line(c, [[0, -74], [0, 0], [52, 30]], LIGHT, 13);
  },
  verification(c) {
    shield(c, 1.05);
    line(c, [[-52, -4], [-14, 36], [58, -46]], "#58d68d", 22);
  },
  welcome(c) {
    poly(c, [[-165, 116], [-120, -70], [-50, -126], [44, -118], [128, -52], [166, 116]], "#2b1c11", GOLD, 7);
    c.beginPath();
    c.moveTo(-58, 116);
    c.lineTo(-58, 4);
    c.arc(0, 4, 58, Math.PI, TAU);
    c.lineTo(58, 116);
    c.closePath();
    paint(c, "#ffdb8f", LIGHT, 7);
    person(c, 0, 84, 0.6, DARK);
  },
  lfg(c) {
    person(c, -104, 40, 0.95);
    person(c, 104, 40, 0.95);
    poly(c, [[0, -74], [42, 14], [30, 58], [0, 74], [-30, 58], [-42, 14]], "#c9521f", GOLD, 6);
    poly(c, [[0, -16], [20, 30], [0, 58], [-20, 30]], LIGHT, null);
    line(c, [[-52, 98], [52, 74]], GOLD, 14);
    line(c, [[-52, 74], [52, 98]], GOLD, 14);
  },
};
