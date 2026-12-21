import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { BankRefusedError } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { parseTrade, type TradeChange } from "../../../../src/infrastructure/http/dashboard/DashboardTradeClient.js";
import { pressTradeButton, runTradeCommand } from "../../../../src/modules/players/trade/tradeActions.js";
import { holdAnswer, tradeAcceptId, tradeCancelId } from "../../../../src/modules/players/trade/tradeCard.js";
import { isKnownComponentInteraction } from "../../../../src/support/interactions/componentCustomIds.js";

const fixture = JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/bot-api/bank-trades.json"), "utf8")) as {
  examples: Record<string, { response: Record<string, unknown> }>;
};
const changeOf = (name: string): TradeChange => {
  const response = fixture.examples[name]!.response;
  return { trade: parseTrade(response.trade), notify: (response.notify as string | null) ?? null, url: response.url as string };
};

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), trace: vi.fn(), write: vi.fn(), has: vi.fn() } as never;
const GUILD = "200000000000000001";
const PROPOSER = "100000000000000001";
const PARTNER = "100000000000000002";
const ID = `tr_${"a1".repeat(16)}`;

function fakeTrades() {
  return {
    list: vi.fn(),
    preview: vi.fn(),
    propose: vi.fn(() => Promise.resolve(changeOf("propose"))),
    answer: vi.fn(() => Promise.resolve(changeOf("answer"))),
    accept: vi.fn(() => Promise.resolve(changeOf("accept"))),
    cancel: vi.fn(() => Promise.resolve(changeOf("cancel"))),
  };
}

function fakeClient(trades: unknown) {
  const sent: Array<{ to: string; payload: Record<string, unknown> }> = [];
  const users = {
    fetch: vi.fn((id: string) => Promise.resolve({ id, bot: false, send: vi.fn((payload: Record<string, unknown>) => (sent.push({ to: id, payload }), Promise.resolve())) })),
  };
  return { client: { dashboardTrades: trades, allowedGuildIds: [GUILD], users }, sent };
}

function press(customId: string, userId: string, client: unknown, guildId: string | null = null) {
  return {
    customId,
    guildId,
    member: null,
    user: { id: userId, username: userId === PROPOSER ? "muaddib" : "chani", displayName: userId === PROPOSER ? "Paul" : "Chani" },
    client,
    reply: vi.fn(() => Promise.resolve()),
    deferUpdate: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
    followUp: vi.fn(() => Promise.resolve()),
  };
}

/** Every custom id in a Components V2 payload, however deeply nested. */
function customIds(payload: unknown): string[] {
  const json = JSON.stringify(payload, (_key, value: unknown) => (value && typeof value === "object" && "toJSON" in value && typeof value.toJSON === "function" ? value.toJSON() : value));
  return [...json.matchAll(/"custom_id":"([^"]+)"/g)].map((match) => match[1]!);
}

describe("/trade buttons", () => {
  it("are known to the component router", () => {
    for (const customId of [tradeAcceptId({ id: ID, rev: 3 }), tradeCancelId({ id: ID }), "trade-confirm:0123456789abcdef"]) {
      expect(isKnownComponentInteraction({ isButton: () => true, customId } as never)).toBe(true);
    }
  });

  it("confirms an answer only for the member who previewed it, then DMs the proposer Accept and Cancel", async () => {
    const trades = fakeTrades();
    const { client, sent } = fakeClient(trades);
    const offer = { solaris: "12000", items: [] };
    const token = holdAnswer({ userId: PARTNER, code: "K7M2Q9XP", rev: 1, offer });

    const stranger = press(`trade-confirm:${token}`, PROPOSER, client);
    await pressTradeButton(stranger as never, logger);
    expect(stranger.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "Only the player who ran `/trade answer` can confirm it." }));
    expect(trades.answer).not.toHaveBeenCalled();

    const owner = press(`trade-confirm:${token}`, PARTNER, client);
    await pressTradeButton(owner as never, logger);
    expect(owner.deferUpdate).toHaveBeenCalledTimes(1);
    expect(trades.answer).toHaveBeenCalledWith({ userId: PARTNER, guildId: GUILD, username: "chani", displayName: "Chani" }, "K7M2Q9XP", 1, offer);
    expect(owner.editReply).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(PROPOSER);
    expect(sent[0]!.payload.allowedMentions).toEqual({ parse: [] });
    expect(customIds(sent[0]!.payload)).toEqual([`trade-accept:${ID}:3`, `trade-cancel:${ID}`]);

    // The token is spent: a second press does nothing on the dashboard.
    const again = press(`trade-confirm:${token}`, PARTNER, client);
    await pressTradeButton(again as never, logger);
    expect(again.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "This confirmation expired. Run `/trade answer` again." }));
    expect(trades.answer).toHaveBeenCalledTimes(1);
  });

  it("accepts the revision on the button and tells the partner without buttons", async () => {
    const trades = fakeTrades();
    const { client, sent } = fakeClient(trades);
    const accept = press(tradeAcceptId({ id: ID, rev: 3 }), PROPOSER, client);
    await pressTradeButton(accept as never, logger);
    expect(trades.accept).toHaveBeenCalledWith(expect.objectContaining({ userId: PROPOSER, guildId: GUILD }), ID, 3);
    expect(sent.map((dm) => dm.to)).toEqual([PARTNER]);
    expect(customIds(sent[0]!.payload)).toEqual([]);
  });

  it("keeps the message and tells only the presser when the dashboard refuses", async () => {
    const trades = fakeTrades();
    trades.cancel.mockRejectedValueOnce(new BankRefusedError("TRADE_EXPIRED", "Expired."));
    const { client, sent } = fakeClient(trades);
    const cancel = press(tradeCancelId({ id: ID }), PROPOSER, client);
    await pressTradeButton(cancel as never, logger);
    expect(cancel.editReply).not.toHaveBeenCalled();
    expect(cancel.followUp).toHaveBeenCalledWith(expect.objectContaining({ flags: expect.any(Number) as number }));
    expect(JSON.stringify(cancel.followUp.mock.calls[0])).toContain("That trade has expired.");
    expect(sent).toHaveLength(0);
  });

  it("refuses presses from servers the bot does not serve", async () => {
    const trades = fakeTrades();
    const { client } = fakeClient(trades);
    const elsewhere = press(tradeCancelId({ id: ID }), PROPOSER, client, "300000000000000003");
    await pressTradeButton(elsewhere as never, logger);
    expect(elsewhere.reply).toHaveBeenCalledTimes(1);
    expect(trades.cancel).not.toHaveBeenCalled();
  });
});

describe("/trade offer", () => {
  function command(options: Record<string, unknown>, client: unknown) {
    return {
      id: "1234567890123456789",
      guildId: GUILD,
      member: { displayName: "Paul" },
      user: { id: PROPOSER, username: "muaddib", displayName: "Paul" },
      client,
      inGuild: () => true,
      options: {
        getSubcommand: () => "offer",
        getString: (name: string) => (options[name] as string | undefined) ?? null,
        getInteger: (name: string) => (options[name] as number | undefined) ?? null,
        getUser: (name: string) => (options[name] as unknown) ?? null,
      },
      reply: vi.fn(() => Promise.resolve()),
      deferReply: vi.fn(() => Promise.resolve()),
      editReply: vi.fn(() => Promise.resolve()),
    };
  }

  it("opens the trade once per interaction and DMs the named partner the code", async () => {
    const trades = fakeTrades();
    const { client, sent } = fakeClient(trades);
    const run = command({ solaris: "5,000", item: "s:Water_Canister:0", quantity: 2, partner: { id: PARTNER, bot: false } }, client);
    await runTradeCommand(run as never, logger);
    expect(run.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(trades.propose).toHaveBeenCalledWith(
      { userId: PROPOSER, guildId: GUILD, username: "muaddib", displayName: "Paul" },
      { solaris: "5000", items: [{ lot: "s:Water_Canister:0", quantity: 2 }] },
      "discord-trade-1234567890123456789",
    );
    expect(sent.map((dm) => dm.to)).toEqual([PARTNER]);
    expect(JSON.stringify(run.editReply.mock.calls[0])).toContain("got the code in a DM");
  });

  it("refuses an empty side and an unreadable amount before asking the dashboard", async () => {
    const trades = fakeTrades();
    const { client } = fakeClient(trades);
    const empty = command({}, client);
    await runTradeCommand(empty as never, logger);
    expect(JSON.stringify(empty.editReply.mock.calls[0])).toContain("Put at least some Solaris or one item");
    const garbled = command({ solaris: "lots" }, client);
    await runTradeCommand(garbled as never, logger);
    expect(JSON.stringify(garbled.editReply.mock.calls[0])).toContain("Type a whole number of Solaris");
    expect(trades.propose).not.toHaveBeenCalled();
  });

  it("never DMs the member themselves", async () => {
    const trades = fakeTrades();
    const { client, sent } = fakeClient(trades);
    await runTradeCommand(command({ solaris: "100", partner: { id: PROPOSER, bot: false } }, client) as never, logger);
    expect(sent).toHaveLength(0);
  });
});
