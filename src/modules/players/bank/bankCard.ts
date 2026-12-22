import type { BankHistory, BankItem, BankLot, BankTransfer, BankView } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";

/** Lots shown in one `/bank balance` answer; the rest are on the dashboard's bank page. */
export const BANK_CARD_LOTS = 15;
export const PAY_NOTE_MAX = 200;
/** Largest Solaris amount one Discord withdrawal may name; the dashboard enforces its own, lower transfer limit. */
const MAX_AMOUNT_DIGITS = 14;

const escape = (text: string) => text.replace(/[*_`~|>#@\\[\]()<]/g, "\\$&");
const stamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

/** A decimal string with thousands separators, without passing through a JavaScript number. */
export function formatSolaris(amount: string): string {
  return amount.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * The Solaris amount a member typed, as a plain decimal string, or null when it is not a whole positive number. Commas,
 * spaces and underscores between digits are accepted ("25,000"); nothing else is guessed.
 */
export function parseSolarisAmount(input: string): string | null {
  const digits = input.trim().replace(/[,\s_]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  const normalized = digits.replace(/^0+/, "");
  if (!normalized || normalized.length > MAX_AMOUNT_DIGITS) return null;
  return normalized;
}

/** One line naming an item: name, grade and, for gear, wear and augments. */
export function itemLabel(item: BankItem): string {
  const parts = [item.name];
  if (item.quality > 0) parts.push(`grade ${item.quality}`);
  if (item.durability) parts.push(`${Math.round((item.durability.current / item.durability.max) * 100)}% durability`);
  if (item.augments > 0) parts.push(`${item.augments} augment${item.augments === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

function lotLine(lot: BankLot): string {
  const held = lot.reserved > 0 ? ` (${lot.reserved} on the way out)` : "";
  return `• ${lot.available}× ${escape(itemLabel(lot.item))}${held}`;
}

const STATE_TEXT: Record<BankTransfer["state"], string> = {
  created: "starting",
  debit_sent: "waiting for the game server",
  credit_sent: "waiting for the game server",
  game_applied: "finishing",
  needs_reconciliation: "waiting for an administrator to check it",
  completed: "done",
  failed: "failed, nothing moved",
};

function transferLine(transfer: BankTransfer): string {
  const what = transfer.asset === "solaris" ? `${formatSolaris(transfer.amount)} Solaris` : `${transfer.amount}× ${escape(transfer.itemName ?? "item")}`;
  const verb = transfer.kind === "deposit" ? "Deposited" : "Withdrew";
  return `• ${verb} ${what}, ${STATE_TEXT[transfer.state]} ${stamp(transfer.updatedAt)}`;
}

/** The `/bank balance` body in English; the bot's translator turns each line into the member's language. */
export function bankBalanceBody(bank: BankView, url: string): string {
  const sections: string[] = [];
  const reserved = bank.solarisReserved !== "0" ? `\n-# ${formatSolaris(bank.solarisReserved)} more is on its way to your character.` : "";
  sections.push(`**Solaris:** ${formatSolaris(bank.solaris)}${reserved}`);
  if (!bank.lots.length) sections.push("**Items:** none stored yet.");
  else {
    const lines = bank.lots.slice(0, BANK_CARD_LOTS).map(lotLine);
    if (bank.lots.length > BANK_CARD_LOTS) lines.push(`-# And ${bank.lots.length - BANK_CARD_LOTS} more on the dashboard.`);
    sections.push(`**Items** (${bank.lots.length} of ${bank.maxLots} slots)\n${lines.join("\n")}`);
  }
  if (bank.transfers.length) sections.push(`**Recent**\n${bank.transfers.map(transferLine).join("\n")}`);
  const notes = [
    bank.enabled
      ? "-# Use `/bank withdraw` while you are logged out of the game; it is in your inventory when you log back in."
      : "-# The bank is closed right now, so nothing can be withdrawn. What you stored is safe.",
    `-# Deposits and full history: ${url}`,
  ];
  sections.push(notes.join("\n"));
  return sections.join("\n\n");
}

/** The `/bank history` body: one page of deposits and withdrawals, newest first. */
export function bankHistoryBody(history: BankHistory, url: string): string {
  if (!history.total) return `No deposits or withdrawals yet.\n\n-# ${url}`;
  const lines = history.transfers.map(transferLine).join("\n");
  const footer = history.page < history.pages
    ? `-# Page ${history.page} of ${history.pages}. Use \`/bank history page:${history.page + 1}\` for older entries.`
    : `-# Page ${history.page} of ${history.pages}.`;
  return `${lines}\n\n${footer}\n-# Payments and trades are not listed here. ${url}`;
}

/** What a withdrawal did, in plain words, and whether it worked. */
export function withdrawalResult(transfer: BankTransfer, url: string): { body: string; ok: boolean | null } {
  const what = transfer.asset === "solaris" ? `**${formatSolaris(transfer.amount)} Solaris**` : `**${transfer.amount}× ${escape(transfer.itemName ?? "item")}**`;
  if (transfer.state === "completed") {
    const note = transfer.restoreNote ? `\n-# ${escape(transfer.restoreNote)}` : "";
    return { body: `${what} moved from your bank to your character. It is there when you next log in.${note}`, ok: true };
  }
  if (transfer.state === "failed") {
    return { body: `${what} did not move. ${failureText(transfer.failureCode)}`, ok: false };
  }
  if (transfer.state === "needs_reconciliation") {
    return {
      body: `The game server did not confirm moving ${what}, so it is on hold. It will not be sent twice; an administrator will check it and settle it.\n-# Follow it on ${url}`,
      ok: null,
    };
  }
  return { body: `Moving ${what} to your character. Check ${url} in a minute to see it finish.`, ok: null };
}

/** A member's note as quoted text: one line, markdown and mentions escaped. */
export function paymentNote(note: string | null | undefined): string {
  const line = note?.replace(/\s+/g, " ").trim().slice(0, PAY_NOTE_MAX);
  return line ? `\n> ${escape(line)}` : "";
}

export function paymentResult(
  payment: { amount: string; state: string; failureCode: string | null },
  recipientId: string,
  note: string | null,
  url: string,
): { body: string; ok: boolean | null } {
  const what = `**${formatSolaris(payment.amount)} Solaris**`;
  if (payment.state === "completed") return { body: `You sent ${what} to <@${recipientId}>.${paymentNote(note)}\n-# ${url}`, ok: true };
  if (payment.state === "failed") {
    const why = payment.failureCode === "BALANCE_LIMIT" ? "Their bank cannot hold that much." : failureText(payment.failureCode);
    return { body: `${what} was not sent. ${why}`, ok: false };
  }
  return { body: `${what} is still on its way to <@${recipientId}>. It finishes by itself.\n-# ${url}`, ok: null };
}

/** The recipient's DM. */
export function paymentReceipt(amount: string, senderId: string, note: string | null, url: string): string {
  return `<@${senderId}> sent you **${formatSolaris(amount)} Solaris**. It is in your player bank.${paymentNote(note)}\n-# ${url}`;
}

const FAILURE_TEXT: Record<string, string> = {
  CONSOLE_REJECTED: "The game server refused the change.",
  INSUFFICIENT_BANK_FUNDS: "Not enough of that in your bank.",
  BALANCE_UNAVAILABLE: "The game server could not be asked for your Solaris.",
  INVENTORY_UNAVAILABLE: "The game server could not be asked for your inventory.",
  RESOLVED_NOT_APPLIED: "An administrator confirmed nothing moved.",
};

function failureText(code: string | null): string {
  return (code && FAILURE_TEXT[code]) || "Nothing was taken from your bank.";
}

/** Autocomplete choices for `/bank withdraw item`, newest wording first, filtered by what the member typed. */
export function lotChoices(lots: readonly BankLot[], query: string): Array<{ name: string; value: string }> {
  const needle = query.trim().toLowerCase();
  return lots
    .filter((lot) => lot.available > 0 && (!needle || lot.item.name.toLowerCase().includes(needle)))
    .slice(0, 25)
    .map((lot) => ({ name: `${lot.available}× ${itemLabel(lot.item)}`.slice(0, 100), value: lot.lot }))
    .filter((choice) => choice.value.length <= 100);
}

/** One idempotency key per Discord command, so a repeat of the same interaction resumes the same transfer. */
export function withdrawalKey(interactionId: string): string {
  return `discord-${interactionId}`;
}

const LOT_CACHE_MS = 30_000;
const LOT_CACHE_MAX = 500;
const lotCache = new Map<string, { at: number; lots: BankLot[] }>();

/**
 * The member's lots for autocomplete, reused for 30 seconds so typing an item name does not spend the member's
 * dashboard read budget on every keystroke. Only suggestions use it; a withdrawal always asks the dashboard afresh.
 */
export async function cachedLots(userId: string, load: () => Promise<BankLot[]>, now = Date.now()): Promise<BankLot[]> {
  const hit = lotCache.get(userId);
  if (hit && now - hit.at < LOT_CACHE_MS) return hit.lots;
  const lots = await load();
  if (lotCache.size >= LOT_CACHE_MAX) lotCache.delete(lotCache.keys().next().value as string);
  lotCache.set(userId, { at: now, lots });
  return lots;
}

/** Forget a member's suggestions after a withdrawal changed their bank. */
export function forgetLots(userId: string): void {
  lotCache.delete(userId);
}
