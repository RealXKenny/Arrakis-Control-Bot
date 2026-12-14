import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { parseDonationReading, type Donation, type DonationMonth } from "../../../../src/infrastructure/http/dashboard/DashboardDonationsClient.js";
import { buildDonationThanks, DonationThanksService, formatMoney } from "../../../../src/modules/community/donations/donationThanks.js";

const URL = "https://ko-fi.com/realxkenny";
const member = "400000000000000001";
const month: DonationMonth = { since: 0, count: 4, totals: [{ currency: "USD", amount: "27.50" }] };
const donation = (overrides: Partial<Donation> = {}): Donation => ({
  id: "3a1fac0c-f960-4506-a60e-824979a74e74",
  receivedAt: Date.parse("2026-12-08T18:12:00.000Z"),
  kind: "tip",
  amount: "5.00",
  currency: "USD",
  public: true,
  name: "Jo Example",
  message: "Keep the spice flowing!",
  tier: null,
  firstPayment: false,
  discordUserId: null,
  test: false,
  ...overrides,
});

describe("Ko-fi thank-you posts", () => {
  it("thanks a public supporter by name with their message, the amount and the month's totals", () => {
    const text = buildDonationThanks(donation(), month, URL);
    expect(text).toContain("**Thank you!** **Jo Example** supported the server with **$5.00** on Ko-fi.");
    expect(text).toContain("> Keep the spice flowing!");
    expect(text).toContain("-# This month: $27.50 from 4 payments · Support the server: https://ko-fi.com/realxkenny");
  });

  it("mentions a supporter who connected Discord, and escapes names and messages", () => {
    expect(buildDonationThanks(donation({ discordUserId: member }), month, URL)).toContain(`<@${member}> supported`);
    const text = buildDonationThanks(donation({ name: "*Shai* <@1>", message: "# loud" }), month, URL);
    expect(text).toContain("**\\*Shai\\* \\<@1\\>**");
    expect(text).toContain("> \\# loud");
  });

  it("thanks private payments anonymously and labels memberships, shop orders, commissions and tests", () => {
    const anonymous = buildDonationThanks(donation({ public: false, name: null, message: null }), month, URL);
    expect(anonymous).toContain("An anonymous supporter supported the server");
    expect(anonymous).not.toContain(">");
    expect(buildDonationThanks(donation({ kind: "subscription", tier: "Sandrider", firstPayment: true, amount: "10.00" }), month, URL))
      .toContain("became a **Sandrider** member on Ko-fi (**$10.00** a month)");
    expect(buildDonationThanks(donation({ kind: "subscription", tier: "Sandrider" }), month, URL)).toContain("renewed their **Sandrider** membership");
    expect(buildDonationThanks(donation({ kind: "shop", currency: "EUR", amount: "3.50" }), month, URL)).toContain("bought from the Ko-fi shop (**€3.50**)");
    expect(buildDonationThanks(donation({ kind: "commission" }), month, URL)).toContain("ordered a commission");
    expect(buildDonationThanks(donation({ test: true }), { since: 0, count: 0, totals: [] }, URL)).toMatch(/test from Ko-fi[\s\S]*-# Support the server/);
  });

  it("formats unknown currencies without failing", () => {
    expect(formatMoney("1.00", "ZZZ")).toMatch(/^ZZZ\s1\.00$/);
    expect(formatMoney("12", "XYZ")).toContain("12");
  });
});

describe("dashboard donations feed parsing", () => {
  it("drops malformed payments and never keeps the details of a private one", () => {
    const parsed = parseDonationReading({
      ok: true,
      apiVersion: "1",
      donations: [
        { ...donation(), receivedAt: "2026-12-08T18:12:00.000Z" },
        { ...donation({ id: "bad id!" }), receivedAt: "2026-12-08T18:12:00.000Z" },
        { ...donation({ id: "amount-0001", amount: "lots" }), receivedAt: "2026-12-08T18:12:00.000Z" },
        { ...donation({ id: "private-0001", public: false, discordUserId: member }), receivedAt: "2026-12-08T18:12:00.000Z" },
      ],
      month: { since: "2026-12-01T00:00:00.000Z", count: 2, totals: [{ currency: "USD", amount: "10.00" }] },
    });
    expect(parsed.donations.map((entry) => entry.id)).toEqual([donation().id, "private-0001"]);
    expect(parsed.donations[1]).toMatchObject({ public: false, name: null, message: null, discordUserId: null });
    expect(() => parseDonationReading({ ok: true, apiVersion: "2", donations: [] })).toThrow();
  });
});

function fakeClient(channelGuild = "900000000000000001") {
  const send = vi.fn().mockResolvedValue(undefined);
  const client = {
    isReady: () => true,
    allowedGuildIds: ["900000000000000001"],
    channels: { fetch: vi.fn().mockResolvedValue({ guildId: channelGuild, isSendable: () => true, send }) },
  } as unknown as Client;
  return { client, send };
}

function storage() {
  const sent = new Set<string>();
  return {
    sent,
    initialize: vi.fn(),
    claim: vi.fn((id: string) => Promise.resolve(sent.has(id) ? false : (sent.add(id), true))),
    prune: vi.fn().mockResolvedValue(0),
  };
}

describe("donation thank-you delivery", () => {
  const config = { channelId: "800000000000000001", url: URL };

  it("posts each payment once, without pinging anyone", async () => {
    const { client, send } = fakeClient();
    const store = storage();
    const feed = { getDonations: vi.fn().mockResolvedValue({ donations: [donation({ discordUserId: member })], month }) };
    const service = new DonationThanksService(client, feed, store, config, { warn: vi.fn(), error: vi.fn() });
    expect(await service.run()).toBe(1);
    expect(await service.run()).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ allowedMentions: { parse: [] } });
    expect([...store.sent]).toEqual([`kofi:${donation().id}`]);
  });

  it("refuses a channel outside the served servers and logs feed failures once", async () => {
    const foreign = fakeClient("700000000000000001");
    const warn = vi.fn();
    const feed = { getDonations: vi.fn().mockResolvedValue({ donations: [donation()], month }) };
    expect(await new DonationThanksService(foreign.client, feed, storage(), config, { warn, error: vi.fn() }).run()).toBe(0);
    expect(foreign.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();

    const error = vi.fn();
    const failing = new DonationThanksService(fakeClient().client, { getDonations: vi.fn().mockRejectedValue(new Error("HTTP 404")) }, storage(), config, { warn: vi.fn(), error });
    await failing.run();
    await failing.run();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
