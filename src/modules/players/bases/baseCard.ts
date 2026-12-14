import type { MemberBase, MemberBases } from "../../../infrastructure/http/dashboard/DashboardBasesClient.js";

/** Bases shown in one `/base` answer; the rest are on the dashboard's Upkeep page. */
export const BASE_CARD_LIMIT = 10;
const LOW_GENERATOR_MS = 24 * 3_600_000;

const stamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;
const escape = (text: string) => text.replace(/[*_`~|>\\]/g, "\\$&");

/** True when the water is at the member's alert level or the generator has under a day of fuel. */
export function baseNeedsCare(base: MemberBase, now = Date.now()): boolean {
  const water = base.waterPercent !== null && base.waterPercent <= base.waterAlertPercent;
  const fuel = base.generatorRunsOutAt !== null && base.generatorRunsOutAt - now <= LOW_GENERATOR_MS;
  return water || fuel;
}

function baseLines(base: MemberBase, now: number): string[] {
  const lines = [`${baseNeedsCare(base, now) ? "⚠️" : "🏠"} **${escape(base.name)}**`];
  if (!base.owned) lines.push("-# Shared with you");
  if (base.waterPercent === null) lines.push("💧 Water level not reported");
  else if (base.waterEmptyAt !== null && base.waterEmptyAt > now) lines.push(`💧 Water **${base.waterPercent}%**, runs dry ${stamp(base.waterEmptyAt)}`);
  else lines.push(`💧 Water **${base.waterPercent}%**`);
  if (base.generatorRunsOutAt === null) lines.push("⚡ Generator fuel not reported");
  else if (base.generatorRunsOutAt <= now) lines.push("⚡ Generator is out of fuel");
  else lines.push(`⚡ Generator fuel runs out ${stamp(base.generatorRunsOutAt)}`);
  return lines;
}

/**
 * The `/base` body in English; the bot's translator turns each line into the member's language. Water time left is
 * an estimate from the dashboard's observed water history and only appears once there is enough of it.
 */
export function baseCardBody(reading: MemberBases, now = Date.now()): string {
  if (reading.status === "unlinked") return "Link your game character with the player link panel first, then try again.";
  if (reading.status === "limited") return "Too many base lookups. Try again in a minute.";
  if (reading.status === "unavailable") return "Your bases are unavailable right now. Please try again shortly.";
  // Narrowed by hand: the bot still compiles without strictNullChecks, which cannot narrow on `status`.
  const ok = reading as Extract<MemberBases, { status: "ok" }>;
  if (!ok.bases.length) return "The game server reports no bases for your character yet.";
  const sorted = [...ok.bases].sort((left, right) => Number(baseNeedsCare(right, now)) - Number(baseNeedsCare(left, now)));
  const blocks = sorted.slice(0, BASE_CARD_LIMIT).map((base) => baseLines(base, now).join("\n"));
  const notes: string[] = [];
  if (sorted.length > BASE_CARD_LIMIT || ok.limited) notes.push(`-# Showing the first ${BASE_CARD_LIMIT} bases.`);
  notes.push(`-# Read ${stamp(ok.observedAt)}. Alert levels and water history: ${ok.url}`);
  return [...blocks, notes.join("\n")].join("\n\n");
}
