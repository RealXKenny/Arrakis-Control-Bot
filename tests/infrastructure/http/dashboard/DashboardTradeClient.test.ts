import { describe, expect, it } from "vitest";

import { DashboardTradeClient, parseTrade } from "../../../../src/infrastructure/http/dashboard/DashboardTradeClient.js";

const ORIGIN = "https://dashboard.example.com";
const member = { userId: "100000000000000001", guildId: "200000000000000001", username: "muaddib", displayName: "Paul" };
const trade = {
  id: `tr_${"a1".repeat(16)}`, rev: 1, role: "proposer", otherName: null, code: "K7M2Q9XP", state: "open",
  youGive: { solaris: "5000", items: [] }, youGet: null, canAccept: false, canCancel: true, cancelledBy: null,
  failureCode: null, waitingOn: null, expiresAt: 2, createdAt: 1, updatedAt: 1,
};
const answering = (body: unknown) => (() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))) as typeof fetch;

describe("DashboardTradeClient", () => {
  it("refuses a dashboard URL that is not a bare HTTPS origin", () => {
    expect(() => new DashboardTradeClient("http://dashboard.example.com", "t")).toThrow();
    expect(() => new DashboardTradeClient("https://user:pass@dashboard.example.com", "t")).toThrow();
  });

  it("refuses malformed trades instead of showing part of what changes hands", () => {
    expect(() => parseTrade({ ...trade, id: "tr_bad" })).toThrow();
    expect(() => parseTrade({ ...trade, state: "teleported" })).toThrow();
    expect(() => parseTrade({ ...trade, youGive: { solaris: "5000", items: [{ item: null, quantity: 1 }] } })).toThrow();
    expect(() => parseTrade({ ...trade, youGive: { solaris: "-1", items: [] } })).toThrow();
    // Optional fields it does not recognise are dropped, not trusted.
    expect(parseTrade({ ...trade, code: "<@1>", otherName: "a\nb", failureCode: "nope lowercase" })).toMatchObject({ code: null, otherName: "a b", failureCode: null });
  });

  it("only DMs a notify target that is a Discord ID and only links to its own dashboard", async () => {
    const change = await new DashboardTradeClient(ORIGIN, "t", answering({ ok: true, apiVersion: "1", status: "ok", trade, notify: "@everyone", url: "https://evil.example/bank" }))
      .cancel(member, trade.id);
    expect(change.notify).toBeNull();
    expect(change.url).toBe(`${ORIGIN}/bank`);
  });

  it("checks what it sends before calling the dashboard", async () => {
    let called = false;
    const fetcher = (() => ((called = true), Promise.resolve(new Response("{}")))) as typeof fetch;
    const client = new DashboardTradeClient(ORIGIN, "t", fetcher);
    await expect(client.propose(member, { solaris: "01", items: [] }, "discord-trade-1")).rejects.toThrow();
    await expect(client.propose(member, { solaris: "1", items: [] }, "short")).rejects.toThrow();
    await expect(client.preview(member, "no!")).rejects.toThrow();
    await expect(client.accept(member, "tr_x", 1)).rejects.toThrow();
    await expect(client.list({ ...member, userId: "me" })).rejects.toThrow();
    expect(called).toBe(false);
  });
});
