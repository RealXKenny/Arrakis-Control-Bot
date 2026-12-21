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
async function findLinkedCharacter(adapter: LinkedCharacterBanDependencies["adapter"], userId: string, commandName = "moderation-ban"): Promise<LinkedCharacterLookup> {
  if (!adapter) return { status: "unavailable", detail: "Player linking is not set up, so no character could be found." };
  try {
    const player = await adapter.getCurrentPlayer({ userId, commandName });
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

type LinkedCharacterUnbanResult =
  | { status: "unbanned"; playerId: string; characterName: string | null }
  | { status: "not-linked" }
  | { status: "unavailable"; detail: string }
  | { status: "failed"; playerId: string; characterName: string | null; detail: string };

/**
 * Lifts the linked character's game ban, the same call `/player actions unban` makes. A Console write, sent once and
 * never retried. A character that was never banned in game is lifted all the same: the Console treats it as done.
 */
async function unbanLinkedCharacter(duneApi: LinkedCharacterBanDependencies["duneApi"], lookup: LinkedCharacterLookup): Promise<LinkedCharacterUnbanResult> {
  if (lookup.status !== "linked") return lookup;
  const { playerId, characterName } = lookup;
  try {
    await duneApi.call("DELETE", BAN_ROUTE, { routeParams: { playerId } });
    return { status: "unbanned", playerId, characterName };
  } catch (error: unknown) {
    return { status: "failed", playerId, characterName, detail: errorDetail(error, "The Console did not lift the ban.") };
  }
}

/** One summary line for the unban card. */
function describeGameUnban(result: LinkedCharacterUnbanResult): string {
  const character = (name: string | null, playerId: string): string => (name ? `**${escapeMarkdown(name)}** (player ${playerId})` : `player ${playerId}`);
  switch (result.status) {
    case "unbanned":
      return `**Game server:** lifted the ban on ${character(result.characterName, result.playerId)}`;
    case "not-linked":
      return "**Game server:** no linked character, Discord unban only";
    case "unavailable":
      return `**Game server:** not changed. ${escapeMarkdown(result.detail)} Use \`/player actions unban\` if they were banned in game.`;
    case "failed":
      return `**Game server:** ⚠️ lifting the ban on ${character(result.characterName, result.playerId)} failed: ${escapeMarkdown(result.detail)} Run \`/player actions unban player-id:${result.playerId}\`.`;
  }
}

/** A short plain-text note for the Discord audit log reason, which the dashboard shows on the member's history. */
function gameUnbanNote(result: LinkedCharacterUnbanResult): string {
  switch (result.status) {
    case "unbanned": return `game ban lifted (player ${result.playerId})`;
    case "not-linked": return "no linked character";
    case "unavailable": return "game ban not checked";
    case "failed": return `game ban NOT lifted (player ${result.playerId})`;
  }
}

export { banLinkedCharacter, describeGameBan, describeGameUnban, findLinkedCharacter, gameUnbanNote, unbanLinkedCharacter };
export type { LinkedCharacterBanResult, LinkedCharacterLookup, LinkedCharacterUnbanResult };
