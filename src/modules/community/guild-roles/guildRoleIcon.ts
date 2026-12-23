import { createCanvas } from "canvas";

/** The one or two letters on a guild's role icon; "House" is skipped, since nearly every guild name starts with it. */
function guildInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const own = words.length > 1 ? words.filter((word) => word.toLowerCase() !== "house") : words;
  return (own.length ? own : words).slice(0, 2).map((word) => [...word][0]!.toUpperCase()).join("") || "?";
}

const hex = (color: number): string => `#${color.toString(16).padStart(6, "0")}`;

/** A sand-rimmed desert medallion in the guild role's colours, with the guild's initials. */
function guildRoleIcon(name: string, primaryColor: number, secondaryColor: number | null): Buffer {
  const canvas = createCanvas(128, 128);
  const ctx = canvas.getContext("2d");
  const disc = (radius: number, style: string | CanvasGradient) => {
    ctx.beginPath();
    ctx.arc(64, 64, radius, 0, Math.PI * 2);
    ctx.fillStyle = style as string;
    ctx.fill();
  };
  const gradient = ctx.createLinearGradient(24, 16, 104, 112);
  gradient.addColorStop(0, hex(primaryColor));
  gradient.addColorStop(1, hex(secondaryColor ?? primaryColor));
  disc(62, "#2a1608");
  disc(56, "#e9b765");
  disc(47, "#2a1608");
  disc(43, gradient as unknown as string);
  const letters = guildInitials(name);
  ctx.font = `bold ${letters.length > 1 ? 44 : 56}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#2a1608";
  ctx.strokeText(letters, 64, 68);
  ctx.fillStyle = "#fff6e3";
  ctx.fillText(letters, 64, 68);
  return canvas.toBuffer("image/png");
}

export { guildInitials, guildRoleIcon };
