import type { Client } from "discord.js";

import type { TicketRecord, TicketReviewInput } from "../../infrastructure/database/tickets/TicketRepository.js";
import { updateTicketArchive } from "./ticketArchive.js";

class TicketReviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TicketReviewValidationError";
  }
}

function parseTicketId(customId: string): number | null {
  const value = customId.split(":", 2)[1];

  if (!value || !/^\d+$/.test(value)) return null;

  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// Yes and no in every language the bot speaks, so a member can answer in the language the form was shown in.
const YES_WORDS = new Set(["yes", "y", "ja", "j", "oui", "o", "sí", "sì", "si", "s", "sim", "да", "д", "так", "tak", "t", "ano", "a", "kyllä", "k", "igen", "i", "evet", "e", "ναι", "ν", "da", "d", "taip", "t", "hai", "हाँ", "हां", "ya", "はい", "예", "네", "ใช่", "có", "是", "對", "对"]);
const NO_WORDS = new Set(["no", "n", "nein", "non", "não", "nao", "нет", "н", "ні", "nie", "ne", "nej", "ei", "nem", "hayır", "hayir", "h", "όχι", "οχι", "ό", "nu", "tidak", "tdk", "नहीं", "いいえ", "아니요", "아니오", "ไม่", "không", "否", "不是", "nee", "nei"]);

function parseTicketReview(ratingValue: string, resolvedValue: string, commentValue: string): TicketReviewInput {
  const normalizedRating = ratingValue.trim();

  if (!/^[1-5]$/.test(normalizedRating)) {
    throw new TicketReviewValidationError("Rating must be a number from 1 to 5.");
  }

  const normalizedResolved = resolvedValue.trim().toLowerCase();
  let resolved: boolean;

  if (YES_WORDS.has(normalizedResolved)) {
    resolved = true;
  } else if (NO_WORDS.has(normalizedResolved)) {
    resolved = false;
  } else {
    throw new TicketReviewValidationError('Enter "Yes" or "No" for whether the issue was resolved.');
  }

  return {
    rating: Number(normalizedRating),
    resolved,
    comment: commentValue.trim(),
  };
}

async function publishTicketReview(client: Client, ticket: TicketRecord): Promise<void> {
  await updateTicketArchive(client, ticket);
}

export { TicketReviewValidationError, parseTicketId, parseTicketReview, publishTicketReview };
