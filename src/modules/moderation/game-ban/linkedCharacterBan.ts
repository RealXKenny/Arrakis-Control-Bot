import { escapeMarkdown } from "discord.js";

import type { DuneApi } from "../../../infrastructure/http/dune-console/DuneApi.js";
import type { DiscordAdapterClient } from "../../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";

/** Route and body of the Console's persistent account ban, the same call `/ban-player` makes. */
const BAN_ROUTE = "/api/players/{playerId}/ban";
const BAN_CONFIRMATION = "BAN PLAYER";
const MAX_REASON_LENGTH = 512;

type LinkedCharacterLookup =
  | { status: "linked"; playerId: string; characterName: string | null }
  | { status: "not-linked" }
  | { status: "unavailable"; detail: string };

type LinkedCharacterBanResult =
  | { status: "banned"; playerId: string; characterName: string | null }
  | { status: "not-linked" }
  | { status: "unavailable"; detail: string }
  | { status: "failed"; playerId: string; characterName: string | null; detail: string };

interface LinkedCharacterBanDependencies {
  adapter: Pick<DiscordAdapterClient, "getCurrentPlayer"> | null;
  duneApi: Pick<DuneApi, "call">;
}

const MAX_DETAIL_LENGTH = 300;
const errorDetail = (error: unknown, fallback: string): string => (error instanceof Error && error.message.trim() ? error.message.trim().slice(0, MAX_DETAIL_LENGTH) : fallback);

/**
 * Finds the Dune character a Discord member linked, using the same player ID as the dashboard (pawn ID, else
 * controller ID). Runs before the Discord ban so a failed lookup is known before anything changes.
 */
async function findLinkedCharacter(adapter: LinkedCharacterBanDependencies["adapter"], userId: string): Promise<LinkedCharacterLookup> {
  if (!adapter) return { status: "unavailable", detail: "Player linking is not set up, so no character could be found." };
  try {
    const player = await adapter.getCurrentPlayer({ userId, commandName: "moderation-ban" });
    if (player?.linked !== true) return { status: "not-linked" };
    const playerId = String(player.pawnId ?? player.controllerId ?? "").trim();
    if (!/^\d+$/.test(playerId)) return { status: "unavailable", detail: "The linked character has no usable player ID." };
    return { status: "linked", playerId, characterName: player.characterName ?? null };
  } catch (error: unknown) {
    return { status: "unavailable", detail: errorDetail(error, "The player link could not be read.") };
  }
}

/** Bans the linked character on the game server. A Console write, so it is sent once and never retried. */
async function banLinkedCharacter(duneApi: LinkedCharacterBanDependencies["duneApi"], lookup: LinkedCharacterLookup, reason: string): Promise<LinkedCharacterBanResult> {
  if (lookup.status !== "linked") return lookup;
  const { playerId, characterName } = lookup;
  try {
    await duneApi.call("POST", BAN_ROUTE, { routeParams: { playerId }, body: { confirmation: BAN_CONFIRMATION, reason: reason.slice(0, MAX_REASON_LENGTH) } });
    return { status: "banned", playerId, characterName };
  } catch (error: unknown) {
    return { status: "failed", playerId, characterName, detail: errorDetail(error, "The Console did not accept the ban.") };
  }
}

/** One summary line for the ban card. */
function describeGameBan(result: LinkedCharacterBanResult): string {
  const character = (name: string | null, playerId: string): string => (name ? `**${escapeMarkdown(name)}** (player ${playerId})` : `player ${playerId}`);
  switch (result.status) {
    case "banned":
      return `**Game server:** banned ${character(result.characterName, result.playerId)}`;
    case "not-linked":
      return "**Game server:** no linked character, Discord ban only";
    case "unavailable":
      return `**Game server:** not banned. ${escapeMarkdown(result.detail)} Use \`/ban-player\` if they play.`;
    case "failed":
      return `**Game server:** ⚠️ banning ${character(result.characterName, result.playerId)} failed: ${escapeMarkdown(result.detail)} Run \`/ban-player player-id:${result.playerId}\`.`;
  }
}

export { banLinkedCharacter, describeGameBan, findLinkedCharacter };
export type { LinkedCharacterBanResult, LinkedCharacterLookup };
