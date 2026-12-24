import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags } from "discord.js";

import type { DuelGame, DuelResult } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { formatSolaris } from "../bank/bankCard.js";

/** How long a challenge can be accepted. */
const DUEL_ACCEPT_MS = 5 * 60_000;
const DISCORD_EPOCH = 1_420_070_400_000;
const PATTERN = /^duel:(a|d):(\d{15,25}):(\d{15,25}):(coin|dice):([1-9]\d{0,13}):(\d{15,25})$/;
const GAMES: Record<DuelGame, string> = { coin: "coin flip", dice: "dice throw" };

/** Everything a challenge needs, carried in its buttons so a restart loses nothing. */
interface Challenge {
  challengerId: string;
  opponentId: string;
  game: DuelGame;
  amount: string;
  /** The id of the `/duel` interaction: it dates the challenge and keys its payment. */
  id: string;
}

const expiresAt = (challenge: Challenge): number => Number(BigInt(challenge.id) >> 22n) + DISCORD_EPOCH + DUEL_ACCEPT_MS;

const customId = (action: "a" | "d", c: Challenge): string => `duel:${action}:${c.challengerId}:${c.opponentId}:${c.game}:${c.amount}:${c.id}`;

function parseDuelButton(value: string): (Challenge & { accept: boolean }) | null {
  const match = PATTERN.exec(value);
  if (!match) return null;
  const [, action, challengerId, opponentId, game, amount, id] = match as unknown as string[];
  return { accept: action === "a", challengerId: challengerId!, opponentId: opponentId!, game: game as DuelGame, amount: amount!, id: id! };
}

function duelCard(body: string, color: number, pingUserId?: string) {
  return {
    components: [createContainer({ title: "## ⚔️ Duel", body, color })],
    allowedMentions: { parse: [], ...(pingUserId ? { users: [pingUserId] } : {}) },
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

function challengeMessage(challenge: Challenge) {
  const card = duelCard(
    `<@${challenge.challengerId}> challenges <@${challenge.opponentId}> to a **${GAMES[challenge.game]}** for **${formatSolaris(challenge.amount)} Solaris** each, from your player banks. The winner takes both stakes.\n-# The challenge ends <t:${Math.floor(expiresAt(challenge) / 1000)}:R>.`,
    PANEL_COLORS.info,
    challenge.opponentId,
  );
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(customId("a", challenge)).setLabel("Accept").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(customId("d", challenge)).setLabel("Decline").setStyle(ButtonStyle.Secondary),
  );
  return { ...card, components: [...card.components, buttons] };
}

const expiredCard = () => duelCard("This challenge ended without an answer. Nothing moved.", PANEL_COLORS.warning);

/**
 * Closes the challenge panel when its time runs out. A panel that no longer has its buttons was answered and is left
 * alone. After a restart the timer is gone, and the next button press closes the panel instead.
 */
function closeWhenExpired(challenge: Challenge, reply: { fetchReply(): Promise<{ components: readonly { type: number }[] }>; editReply(card: ReturnType<typeof expiredCard>): Promise<unknown> }): void {
  const timer = setTimeout(() => {
    void reply
      .fetchReply()
      .then((message) => (message.components.some((part) => part.type === ComponentType.ActionRow) ? reply.editReply(expiredCard()) : null))
      // A deleted message needs nothing.
      .catch(() => undefined);
  }, Math.max(0, expiresAt(challenge) - Date.now()));
  timer.unref();
}

/** The public outcome of an accepted challenge. */
function duelOutcome(challenge: Challenge, result: DuelResult) {
  if (result.state === "completed" && result.winnerId) {
    const loserId = result.winnerId === challenge.challengerId ? challenge.opponentId : challenge.challengerId;
    const throws = result.rolls.length
      ? `\n-# Throws (challenger first): ${result.rolls.map(([mine, theirs]) => `${mine}–${theirs}${mine === theirs ? " (tie)" : ""}`).join(", ")}`
      : "";
    return duelCard(`<@${result.winnerId}> won the **${GAMES[challenge.game]}** and takes **${formatSolaris(result.amount)} Solaris** from <@${loserId}>.${throws}`, PANEL_COLORS.success);
  }
  if (result.state === "failed") {
    const who = result.failedUserId ? `<@${result.failedUserId}>` : "One of the players";
    const why = result.failureCode === "INSUFFICIENT_BANK_FUNDS"
      ? `${who} does not have enough Solaris in their bank.`
      : result.failureCode === "DAILY_LIMIT"
        ? `${who} would pass their daily casino limit.`
        : result.failureCode === "BALANCE_LIMIT"
          ? `${who} cannot hold that many more Solaris.`
          : "The duel could not be played.";
    return duelCard(`${why} Nothing moved.`, PANEL_COLORS.warning);
  }
  return duelCard("The duel is still being settled. Check your bank on the dashboard in a minute.", PANEL_COLORS.warning);
}

export { DUEL_ACCEPT_MS, challengeMessage, closeWhenExpired, duelCard, duelOutcome, expiredCard, expiresAt, parseDuelButton };
export type { Challenge };
