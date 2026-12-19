import type { Whereami, WhereamiPlace } from "../../../infrastructure/http/dashboard/DashboardWhereamiClient.js";

/** How long after logging out `/whereami` still answers; the dashboard enforces it, this only words the reply. */
export const WHEREAMI_LOGOUT_MINUTES = 15;

const stamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;
const escape = (text: string) => text.replace(/[*_`~|>\\]/g, "\\$&");
const thousands = (value: number) => value.toLocaleString("en-US");

function placeLine(place: WhereamiPlace | null, mapLabel: string | null): string {
  const map = mapLabel ? escape(mapLabel) : null;
  if (!place) return map ? `📍 You are on **${map}**.` : "📍 Somewhere the live map does not show (a dungeon or instance).";
  const name = escape(place.name);
  if (place.kind === "sector") return place.pvp ? `📍 Deep Desert sector **${name}** (PvP).` : `📍 Deep Desert sector **${name}** (PvE).`;
  if (place.kind === "hub") return `📍 You are in **${name}**.`;
  if (place.kind === "near") return map ? `📍 Near **${name}** (${map}).` : `📍 Near **${name}**.`;
  return map ? `📍 You are in **${name}** (${map}).` : `📍 You are in **${name}**.`;
}

/**
 * The `/whereami` body in English (#113); the bot's translator turns each line into the member's language. Only ever
 * built for the member who ran the command, and always sent privately.
 */
export function whereamiCardBody(reading: Whereami): string {
  if (reading.status === "unlinked") return "Link your game character with the player link panel first, then try again.";
  if (reading.status === "limited") return "Too many location lookups. Try again in a minute.";
  if (reading.status === "disabled") return "Character positions are not available on this server.";
  if (reading.status === "unavailable") return "Your position is unavailable right now. Please try again shortly.";
  const rule = `\`/whereami\` works while you are online and for ${WHEREAMI_LOGOUT_MINUTES} minutes after you log out.`;
  if (reading.status === "offline") {
    // Narrowed by hand, as in the other dashboard cards.
    const offline = reading as Extract<Whereami, { status: "offline" }>;
    return [offline.lastSeenAt === null ? "Your character is offline." : `Your character went offline ${stamp(offline.lastSeenAt)}.`, rule].join("\n");
  }
  const ok = reading as Extract<Whereami, { status: "ok" }>;
  const lines = [
    ok.online ? "Your character is online." : ok.lastSeenAt === null ? "Your character just logged out." : `Your character logged out ${stamp(ok.lastSeenAt)}.`,
    placeLine(ok.place, ok.mapLabel),
    `-# Coordinates: ${thousands(ok.position.x)}, ${thousands(ok.position.y)}, ${thousands(ok.position.z)}`,
    `-# The game saves positions about once a minute. Live map: ${ok.url}`,
  ];
  return lines.join("\n");
}
