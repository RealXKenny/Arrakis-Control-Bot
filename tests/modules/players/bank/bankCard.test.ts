import { describe, expect, it, vi } from "vitest";

import type { BankLot, BankTransfer, BankView } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { BANK_CARD_LOTS,
  bankBalanceBody,
  cachedLots,
  forgetLots,
  formatSolaris,
  lotChoices,
  parseSolarisAmount,
  withdrawalKey,
  withdrawalResult, bankHistoryBody } from "../../../../src/modules/players/bank/bankCard.js";

const URL = "https://dashboard.example.com/bank";
const lot = (name: string, extra: Partial<BankLot> = {}): BankLot => ({
  lot: `s:${name.replace(/\W/g, "_")}:0`,
  item: { templateId: name, name, quality: 0, durability: null, augments: 0 },
  available: 3,
  reserved: 0,
  ...extra,
});
const transfer = (extra: Partial<BankTransfer> = {}): BankTransfer => ({
  id: "bwd_discord-1",
  kind: "withdrawal",
  asset: "solaris",
  amount: "25000",
  itemName: null,
  state: "completed",
  failureCode: null,
  restoreNote: null,
  createdAt: 1_765_224_000_000,
  updatedAt: 1_765_224_002_000,
  ...extra,
});
const view = (extra: Partial<BankView> = {}): BankView => ({
  enabled: true,
  solaris: "1250000",
  solarisReserved: "0",
  lots: [],
  maxLots: 200,
  transfers: [],
  ...extra,
});

describe("bank amounts", () => {
  it("accepts whole numbers with separators and keeps them as strings", () => {
    expect(parseSolarisAmount("25,000")).toBe("25000");
    expect(parseSolarisAmount(" 1 000 000 ")).toBe("1000000");
    expect(parseSolarisAmount("0007")).toBe("7");
    expect(formatSolaris("123456789012345")).toBe("123,456,789,012,345");
  });

  it("refuses anything that is not a whole positive amount", () => {
    for (const input of ["", "0", "-5", "1.5", "5k", "1e6", "123456789012345", "abc"]) expect(parseSolarisAmount(input), input).toBeNull();
  });
});

describe("/bank balance", () => {
  it("shows Solaris, items, reserved amounts and recent transfers", () => {
    const body = bankBalanceBody(view({
      solarisReserved: "5000",
      lots: [lot("Water Canister"), lot("Sandbike Booster", { item: { templateId: "b", name: "Sandbike Booster", quality: 3, durability: { current: 80, max: 100 }, augments: 1 }, available: 1, reserved: 1 })],
      transfers: [transfer({ state: "needs_reconciliation" })],
    }), URL);
    expect(body).toContain("**Solaris:** 1,250,000");
    expect(body).toContain("5,000 more is on its way");
    expect(body).toContain("3× Water Canister");
    expect(body).toContain("1× Sandbike Booster · grade 3 · 80% durability · 1 augment (1 on the way out)");
    expect(body).toContain("waiting for an administrator");
    expect(body).toContain(URL);
  });

  it("caps the items shown and says when the bank is closed", () => {
    const lots = Array.from({ length: BANK_CARD_LOTS + 4 }, (_, index) => lot(`Item ${index}`));
    const body = bankBalanceBody(view({ enabled: false, lots }), URL);
    expect(body).toContain("And 4 more on the dashboard.");
    expect(body).toContain("The bank is closed right now");
    expect(body).not.toContain("Item 16");
  });

  it("escapes item names so they cannot format or ping", () => {
    expect(bankBalanceBody(view({ lots: [lot("**Bold** @everyone [x](y)")] }), URL)).toContain("\\*\\*Bold\\*\\* \\@everyone \\[x\\]\\(y\\)");
  });
});

describe("/bank withdraw", () => {
  it("describes each outcome honestly", () => {
    expect(withdrawalResult(transfer(), URL)).toMatchObject({ ok: true, body: expect.stringContaining("**25,000 Solaris** moved") });
    expect(withdrawalResult(transfer({ state: "failed", failureCode: "INSUFFICIENT_BANK_FUNDS" }), URL))
      .toMatchObject({ ok: false, body: expect.stringContaining("Not enough of that in your bank.") });
    expect(withdrawalResult(transfer({ state: "needs_reconciliation" }), URL))
      .toMatchObject({ ok: null, body: expect.stringContaining("will not be sent twice") });
    expect(withdrawalResult(transfer({ asset: "item", amount: "2", itemName: "Water Canister", state: "credit_sent" }), URL))
      .toMatchObject({ ok: null, body: expect.stringContaining("Moving **2× Water Canister**") });
  });

  it("keys a withdrawal by its Discord interaction", () => {
    expect(withdrawalKey("1234567890123456789")).toBe("discord-1234567890123456789");
    expect(withdrawalKey("1234567890123456789")).toMatch(/^[A-Za-z0-9_.-]{8,64}$/);
  });

  it("suggests only available items matching what was typed", () => {
    const choices = lotChoices([lot("Water Canister"), lot("Spice Melange"), lot("Empty", { available: 0 })], "wat");
    expect(choices).toEqual([{ name: "3× Water Canister", value: "s:Water_Canister:0" }]);
    expect(lotChoices(Array.from({ length: 40 }, (_, index) => lot(`Item ${index}`)), "")).toHaveLength(25);
  });

  it("reuses suggestions briefly and forgets them after a withdrawal", async () => {
    const load = vi.fn(() => Promise.resolve([lot("Water Canister")]));
    await cachedLots("u1", load, 1_000);
    await cachedLots("u1", load, 20_000);
    expect(load).toHaveBeenCalledTimes(1);
    await cachedLots("u1", load, 40_000);
    expect(load).toHaveBeenCalledTimes(2);
    forgetLots("u1");
    await cachedLots("u1", load, 41_000);
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe("/bank history card", () => {
  const url = "https://dashboard.example.com/bank";
  const transfer = {
    id: "bwd_1", kind: "withdrawal" as const, asset: "solaris" as const, amount: "5000", itemName: null,
    state: "completed" as const, failureCode: null, restoreNote: null, createdAt: 1_765_224_000_000, updatedAt: 1_765_224_001_000,
  };

  it("lists a page and says how to reach older entries", () => {
    const body = bankHistoryBody({ transfers: [transfer], page: 1, pages: 3, total: 23 }, url);
    expect(body).toContain("• Withdrew 5,000 Solaris, done <t:1765224001:R>");
    expect(body).toContain("Page 1 of 3. Use `/bank history page:2`");
  });

  it("says when there is nothing yet", () => {
    expect(bankHistoryBody({ transfers: [], page: 1, pages: 1, total: 0 }, url)).toContain("No deposits or withdrawals yet.");
  });
});

