import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parseTrade, type Trade } from "../../../../src/infrastructure/http/dashboard/DashboardTradeClient.js";
import {
  answerPreviewBody,
  holdAnswer,
  offerCreatedBody,
  parseTradeAcceptId,
  parseTradeCancelId,
  parseTradeConfirmId,
  sideLines,
  takeAnswer,
  tradeAcceptId,
  tradeBlock,
  tradeCancelId,
  tradeCodeNoticeBody,
  tradeKey,
  tradeNoticeBody,
  tradeRefusalText,
  tradeStateText,
} from "../../../../src/modules/players/trade/tradeCard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/bot-api/bank-trades.json"), "utf8")) as {
  examples: Record<string, { response: Record<string, unknown> }>;
};
const tradeOf = (name: string): Trade => parseTrade(fixture.examples[name]!.response.trade);
const URL = "https://dashboard.example.com/bank";
const ID = `tr_${"a1".repeat(16)}`;

describe("trade button ids", () => {
  it("round-trip and refuse anything malformed", () => {
    expect(parseTradeAcceptId(tradeAcceptId({ id: ID, rev: 3 }))).toEqual({ id: ID, rev: 3 });
    expect(parseTradeCancelId(tradeCancelId({ id: ID }))).toBe(ID);
    expect(tradeAcceptId({ id: ID, rev: 3 }).length).toBeLessThanOrEqual(100);
    expect(parseTradeAcceptId(`trade-accept:${ID}`)).toBeNull();
    expect(parseTradeAcceptId("trade-accept:tr_nothex:1")).toBeNull();
    expect(parseTradeAcceptId(`trade-accept:${ID}:-1`)).toBeNull();
    expect(parseTradeCancelId("trade-cancel:../x")).toBeNull();
    expect(parseTradeConfirmId("trade-confirm:0123456789abcdef")).toBe("0123456789abcdef");
    expect(parseTradeConfirmId("trade-confirm:short")).toBeNull();
  });
});

describe("trade text", () => {
  it("lists a side with Solaris first, escapes item names and says nothing for an empty side", () => {
    expect(sideLines({ solaris: "25000", items: [] })).toEqual(["• 25,000 Solaris"]);
    expect(sideLines({ solaris: "0", items: [] })).toEqual(["• Nothing"]);
    const item = { templateId: "x", name: "Knife *sharp*", quality: 2, durability: null, augments: 0 };
    expect(sideLines({ solaris: "0", items: [{ item, quantity: 3 }] })).toEqual(["• 3× Knife \\*sharp\\* · grade 2"]);
  });

  it("shows the code only to the proposer of an open trade, and an expiry only while it is live", () => {
    const open = tradeOf("propose");
    expect(tradeStateText(open)).toBe("Waiting for an answer. Code: `K7M2Q9XP`");
    expect(tradeBlock(open)).toContain("**Your trade offer**");
    expect(tradeBlock(open)).toContain("-# Expires <t:");
    const settled = tradeOf("accept");
    expect(tradeBlock(settled)).toContain("**Trade with Chani**");
    expect(tradeBlock(settled)).not.toContain("Expires");
    expect(tradeStateText({ ...settled, waitingOn: "VAULT_FULL" })).toBe("Waiting for room in a bank before it can finish.");
    expect(tradeStateText({ ...tradeOf("cancel"), cancelledBy: "expired" })).toMatch(/^Expired/);
  });

  it("tells the proposer whether the partner got the code", () => {
    const open = tradeOf("propose");
    expect(offerCreatedBody(open, URL, true)).toContain("got the code in a DM");
    expect(offerCreatedBody(open, URL, false)).toContain("share the code yourself");
    expect(offerCreatedBody(open, URL, null)).not.toContain("DM");
  });

  it("writes the other member's DM from their side of the trade", () => {
    const answered = tradeOf("answer");
    const notice = tradeNoticeBody(answered, "Chani", URL)!;
    // The partner gave 12,000 Solaris; for the proposer reading the DM that is what they get.
    expect(notice).toBe([
      "**Chani answered your trade offer.**",
      "You give:",
      "• 5,000 Solaris",
      "• 2× Water Canister",
      "You get:",
      "• 12,000 Solaris",
      "",
      "Accept it or cancel it below, with `/trade list`, or on the dashboard.",
      `-# ${URL}`,
    ].join("\n"));
    expect(tradeNoticeBody(tradeOf("accept"), "Paul", URL)).toContain("**Paul accepted your trade.**");
    expect(tradeNoticeBody(tradeOf("cancel"), "Paul", URL)).toContain("cancelled a trade with you");
    expect(tradeNoticeBody(tradeOf("propose"), "Paul", URL)).toBeNull();
    expect(tradeNoticeBody(answered, "@everyone", URL)).toContain("\\@everyone");
  });

  it("hands the partner the code with what they would get", () => {
    const body = tradeCodeNoticeBody(tradeOf("propose"), "Paul", URL);
    expect(body).toContain("**Paul offered you a trade.**");
    expect(body).toContain("`/trade answer code:K7M2Q9XP`");
    expect(body).toContain("• 5,000 Solaris");
  });

  it("previews both sides before the partner commits", () => {
    const preview = { id: ID, rev: 1, proposerName: "Paul", youGet: { solaris: "5000", items: [] }, expiresAt: 1765310400000 };
    const body = answerPreviewBody(preview, { solaris: "0", items: [{ lot: "s:Knife:0", quantity: 1 }] }, ["Knife"]);
    expect(body).toContain("**Trade from Paul**");
    expect(body).toContain("You get:\n• 5,000 Solaris\nYou give:\n• 1× Knife");
  });

  it("uses the bot's wording for known refusals and the dashboard's for the rest", () => {
    expect(tradeRefusalText("TRADE_OWN", "x")).toBe("That is your own trade. Give the code to the other player.");
    expect(tradeRefusalText("SOMETHING_NEW", "The dashboard's reason.")).toBe("The dashboard's reason.");
  });

  it("translates every fixed line it writes", () => {
    const body = tradeNoticeBody(tradeOf("answer"), "Chani", URL)!;
    const german = body.split("\n").map((line) => translate("de", line));
    expect(german[0]).toBe("**Chani hat dein Handelsangebot beantwortet.**");
    expect(german[1]).toBe("Du gibst:");
    expect(translate("fr", "Waiting for an answer. Code: `K7M2Q9XP`")).toBe("En attente d'une réponse. Code : `K7M2Q9XP`");
  });
});

describe("held answers", () => {
  const answer = { userId: "100000000000000002", code: "K7M2Q9XP", rev: 1, offer: { solaris: "12000", items: [] } };

  it("belong to the member who previewed, work once and expire after 10 minutes", () => {
    const now = 1_000_000;
    const token = holdAnswer(answer, now);
    expect(parseTradeConfirmId(`trade-confirm:${token}`)).toBe(token);
    expect(takeAnswer(token, "100000000000000009", now)).toBe("other");
    expect(takeAnswer(token, answer.userId, now)).toEqual(answer);
    expect(takeAnswer(token, answer.userId, now)).toBe("expired");
    const stale = holdAnswer(answer, now);
    expect(takeAnswer(stale, answer.userId, now + 10 * 60_000)).toBe("expired");
  });

  it("derive one idempotency key per interaction that the dashboard accepts", () => {
    expect(tradeKey("1234567890123456789")).toMatch(/^[A-Za-z0-9_.-]{8,64}$/);
  });
});
