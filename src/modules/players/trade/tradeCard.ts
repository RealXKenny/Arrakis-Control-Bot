import { randomBytes } from "node:crypto";

import type { Trade, TradeOffer, TradePreview, TradeSide } from "../../../infrastructure/http/dashboard/DashboardTradeClient.js";
import { formatSolaris, itemLabel } from "../bank/bankCard.js";

/**
 * `/trade` text and buttons (#68). Every line is plain English with values in fixed places, so the interaction and DM
 * translators turn it into the member's language line by line (each template has a row in `botPhraseRows.ts`).
 *
 * Button ids are stable contracts (registered in `componentCustomIds.ts`):
 * - `trade-confirm:<token>`: the partner confirms the answer they previewed (token from `holdAnswer`, bound to them).
 * - `trade-accept:<trade id>:<rev>`: the proposer accepts exactly that revision; a newer one is refused by the dashboard.
 * - `trade-cancel:<trade id>`: either side cancels while the dashboard allows it.
 * None of them is a security boundary: the dashboard checks that the presser is the right member of that trade.
 */
export const TRADE_CONFIRM_PREFIX = "trade-confirm:";
export const TRADE_ACCEPT_PREFIX = "trade-accept:";
export const TRADE_CANCEL_PREFIX = "trade-cancel:";

const TRADE_ID = /^tr_[a-f0-9]{32}$/;
const TOKEN = /^[a-f0-9]{16}$/;

const escape = (text: string) => text.replace(/[*_`~|>#@\\[\]()<]/g, "\\$&");
const stamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

export function tradeAcceptId(trade: Pick<Trade, "id" | "rev">): string {
  return `${TRADE_ACCEPT_PREFIX}${trade.id}:${trade.rev}`;
}

export function tradeCancelId(trade: Pick<Trade, "id">): string {
  return `${TRADE_CANCEL_PREFIX}${trade.id}`;
}

export function parseTradeAcceptId(customId: string): { id: string; rev: number } | null {
  if (!customId.startsWith(TRADE_ACCEPT_PREFIX)) return null;
  const [id, rev] = customId.slice(TRADE_ACCEPT_PREFIX.length).split(":");
  if (!id || !TRADE_ID.test(id) || !rev || !/^\d{1,7}$/.test(rev)) return null;
  return { id, rev: Number(rev) };
}

export function parseTradeCancelId(customId: string): string | null {
  if (!customId.startsWith(TRADE_CANCEL_PREFIX)) return null;
  const id = customId.slice(TRADE_CANCEL_PREFIX.length);
  return TRADE_ID.test(id) ? id : null;
}

export function parseTradeConfirmId(customId: string): string | null {
  if (!customId.startsWith(TRADE_CONFIRM_PREFIX)) return null;
  const token = customId.slice(TRADE_CONFIRM_PREFIX.length);
  return TOKEN.test(token) ? token : null;
}

/** One side as bullet lines: Solaris first, then each item. "Nothing" for an empty side. */
export function sideLines(side: TradeSide): string[] {
  const lines: string[] = [];
  if (side.solaris !== "0") lines.push(`• ${formatSolaris(side.solaris)} Solaris`);
  for (const line of side.items) lines.push(`• ${line.quantity}× ${escape(itemLabel(line.item))}`);
  return lines.length ? lines : ["• Nothing"];
}

/** The state of a trade in words, from the reader's side. */
export function tradeStateText(trade: Trade): string {
  switch (trade.state) {
    case "offering":
      return "Setting up your offer.";
    case "open":
      return trade.code ? `Waiting for an answer. Code: \`${trade.code}\`` : "Waiting for an answer.";
    case "answering":
      return "Someone is answering it right now.";
    case "answered":
      return trade.role === "proposer" ? "Answered. Accept it or cancel it." : "Waiting for the other player to accept.";
    case "settling":
      return trade.waitingOn ? "Waiting for room in a bank before it can finish." : "Accepted. Both sides are moving into the banks.";
    case "completed":
      return "Done. Both sides are in the banks.";
    case "cancelling":
    case "cancelled":
      return trade.cancelledBy === "expired" ? "Expired. Everything went back to its bank." : "Cancelled. Everything went back to its bank.";
  }
}

/** One trade as a block of lines for `/trade list` and the result of every change. */
export function tradeBlock(trade: Trade): string {
  const other = trade.otherName ? escape(trade.otherName) : null;
  const heading = other ? `**Trade with ${other}**` : "**Your trade offer**";
  const lines = [heading, tradeStateText(trade), "You give:", ...sideLines(trade.youGive)];
  if (trade.youGet) lines.push("You get:", ...sideLines(trade.youGet));
  const live = trade.state === "open" || trade.state === "answering" || trade.state === "answered";
  if (live) lines.push(`-# Expires ${stamp(trade.expiresAt)}`);
  return lines.join("\n");
}

/** The answer to `/trade offer`: the code, and how the partner answers it. */
export function offerCreatedBody(trade: Trade, url: string, partnerTold: boolean | null): string {
  const lines = [tradeBlock(trade), ""];
  if (trade.code) {
    lines.push(`Give this code to the other player: \`${trade.code}\``);
    lines.push("They answer it with `/trade answer` or on the dashboard's Bank page. Your offer is held in your bank until then.");
  }
  if (partnerTold === true) lines.push("-# The other player got the code in a DM.");
  if (partnerTold === false) lines.push("-# The other player could not be sent a DM, so share the code yourself.");
  lines.push(`-# Every trade: ${url}`);
  return lines.join("\n");
}

/** The preview shown before the partner commits: what they get and what they would give. */
export function answerPreviewBody(preview: TradePreview, offer: TradeOffer, giveNames: string[]): string {
  const give: string[] = [];
  if (offer.solaris !== "0") give.push(`• ${formatSolaris(offer.solaris)} Solaris`);
  offer.items.forEach((line, index) => give.push(`• ${line.quantity}× ${escape(giveNames[index] ?? "item")}`));
  return [
    `**Trade from ${escape(preview.proposerName)}**`,
    "You get:",
    ...sideLines(preview.youGet),
    "You give:",
    ...(give.length ? give : ["• Nothing"]),
    "",
    "Press Confirm to answer. What you give is held in your bank until they accept or cancel.",
    `-# This confirmation works for 10 minutes. The trade expires ${stamp(preview.expiresAt)}.`,
  ].join("\n");
}

/** The DM to the other member after a change that is news for them. Null when nothing needs saying. */
export function tradeNoticeBody(trade: Trade, actorName: string, url: string): string | null {
  const who = escape(actorName);
  // `trade` is the actor's view; the recipient's "you give" is the actor's "you get".
  const theirs: Trade = { ...trade, youGive: trade.youGet ?? { solaris: "0", items: [] }, youGet: trade.youGive };
  const give = ["You give:", ...sideLines(theirs.youGive)];
  const get = ["You get:", ...sideLines(theirs.youGet ?? { solaris: "0", items: [] })];
  if (trade.state === "answered") {
    return [`**${who} answered your trade offer.**`, ...give, ...get, "", "Accept it or cancel it below, with `/trade list`, or on the dashboard.", `-# ${url}`].join("\n");
  }
  if (trade.state === "settling" || trade.state === "completed") {
    return [`**${who} accepted your trade.**`, ...give, ...get, "", "Both sides are moving into the banks.", `-# ${url}`].join("\n");
  }
  if (trade.state === "cancelling" || trade.state === "cancelled") {
    return [`**${who} cancelled a trade with you.**`, "Everything you offered went back to your bank.", `-# ${url}`].join("\n");
  }
  return null;
}

/** The DM that hands the partner the code when the proposer named them in `/trade offer`. */
export function tradeCodeNoticeBody(trade: Trade, proposerName: string, url: string): string {
  return [
    `**${escape(proposerName)} offered you a trade.**`,
    "You get:",
    ...sideLines(trade.youGive),
    "",
    `Answer it with \`/trade answer code:${trade.code ?? ""}\` on the server, or on the dashboard's Bank page.`,
    `-# The offer expires ${stamp(trade.expiresAt)}. ${url}`,
  ].join("\n");
}

const REFUSALS: Record<string, string> = {
  NOT_LINKED: "Link your game character with the player link panel first, then try again.",
  TRADE_NOT_FOUND: "No open trade has that code. Check it with the other player.",
  TRADE_OWN: "That is your own trade. Give the code to the other player.",
  TRADE_EXPIRED: "That trade has expired. Everything went back to its bank.",
  TRADE_EMPTY: "Put at least some Solaris or one item in your side of the trade.",
};

/** A refusal in plain words: known codes get the bot's wording, anything else the dashboard's own reason. */
export function tradeRefusalText(code: string, reason: string): string {
  return REFUSALS[code] ?? reason;
}

/**
 * Answers waiting for the partner's Confirm press. In memory on purpose: a token only lives 10 minutes, a restart just
 * means running `/trade answer` again, and nothing is held in a bank until Confirm. Bound to the member who previewed,
 * used at most once, and capped so a flood of previews cannot grow it without limit.
 */
export interface HeldAnswer {
  userId: string;
  code: string;
  rev: number;
  offer: TradeOffer;
}

const HOLD_MS = 10 * 60_000;
const HOLD_MAX = 500;
const held = new Map<string, HeldAnswer & { until: number }>();

export function holdAnswer(answer: HeldAnswer, now = Date.now()): string {
  for (const [token, entry] of held) if (entry.until <= now) held.delete(token);
  if (held.size >= HOLD_MAX) held.delete(held.keys().next().value as string);
  const token = randomBytes(8).toString("hex");
  held.set(token, { ...answer, until: now + HOLD_MS });
  return token;
}

/**
 * Takes a held answer for the member who pressed Confirm. Returns "expired" for an unknown or stale token and "other"
 * when someone else pressed it (the token stays for its owner).
 */
export function takeAnswer(token: string, userId: string, now = Date.now()): HeldAnswer | "expired" | "other" {
  const entry = held.get(token);
  if (!entry || entry.until <= now) {
    held.delete(token);
    return "expired";
  }
  if (entry.userId !== userId) return "other";
  held.delete(token);
  return { userId: entry.userId, code: entry.code, rev: entry.rev, offer: entry.offer };
}

/** One idempotency key per Discord command, so a repeat of the same interaction returns the same trade. */
export function tradeKey(interactionId: string): string {
  return `discord-trade-${interactionId}`;
}
