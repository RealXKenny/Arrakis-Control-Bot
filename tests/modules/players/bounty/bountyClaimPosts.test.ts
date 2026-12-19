import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { loadBountyClaimsConfig } from "../../../../src/infrastructure/config/bountyClaims.js";
import { parseBountyClaims, type BountyClaim } from "../../../../src/infrastructure/http/dashboard/DashboardBountyClaimsClient.js";
import { buildBountyClaimPost, BountyClaimPostService } from "../../../../src/modules/players/bounty/bountyClaimPosts.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const BOARD = "https://dashboard.example.com/pvp?tab=bounties";
const claim = (overrides: Partial<BountyClaim> = {}): BountyClaim => ({
  id: `bt_${"b2".repeat(16)}`,
  targetName: "Feyd",
  hunterName: "Paul",
  amount: "25000",
  claimedAt: Date.parse("2026-12-08T18:30:00.000Z"),
  ...overrides,
});

describe("bounty claimed posts (#73)", () => {
  it("names the hunter, the target and the reward, and links the board", () => {
    expect(buildBountyClaimPost(claim(), BOARD)).toBe(
      `**Paul** collected the **25,000 Solaris** bounty on **Feyd**.\n-# Post your own bounty with /bounty post or on the bounty board: ${BOARD}`,
    );
    expect(buildBountyClaimPost(claim({ hunterName: null }), null)).toBe(
      "A hunter collected the **25,000 Solaris** bounty on **Feyd**.\n-# Post your own bounty with /bounty post.",
    );
  });

  it("escapes names so they cannot format the line or mention anyone", () => {
    const text = buildBountyClaimPost(claim({ hunterName: "@everyone", targetName: "*Feyd*" }), null);
    expect(text).toContain("**\\@everyone**");
    expect(text).toContain("**\\*Feyd\\***");
  });

  it("translates the post", () => {
    expect(translate("de", "**Paul** collected the **25,000 Solaris** bounty on **Feyd**.")).toBe(
      "**Paul** hat das Kopfgeld von **25,000 Solaris** auf **Feyd** eingelöst.",
    );
  });
});

describe("bounty claims feed parsing", () => {
  it("drops malformed rows, keeps only links to the configured dashboard and refuses a malformed answer", () => {
    const origin = "https://dashboard.example.com";
    const row = { id: `bt_${"b2".repeat(16)}`, targetName: "Feyd\nRautha", hunterName: "", amount: "25000", claimedAt: "2026-12-08T18:30:00.000Z" };
    const parsed = parseBountyClaims({
      ok: true,
      apiVersion: "1",
      claims: [row, { ...row, id: "bt_bad" }, { ...row, amount: "-5" }, { ...row, amount: "0" }, { ...row, claimedAt: "soon" }],
      url: "https://evil.example/pvp",
    }, origin);
    expect(parsed).toEqual({ claims: [{ ...row, targetName: "Feyd Rautha", hunterName: null, claimedAt: Date.parse(row.claimedAt) }], url: null });
    expect(() => parseBountyClaims({ ok: true, apiVersion: "2", claims: [] }, origin)).toThrow();
  });
});

describe("BOUNTY_CLAIMS_CHANNEL_ID", () => {
  it("is off when empty or off and refuses anything but a channel ID", () => {
    expect(loadBountyClaimsConfig({})).toBeUndefined();
    expect(loadBountyClaimsConfig({ BOUNTY_CLAIMS_CHANNEL_ID: " off " })).toBeUndefined();
    expect(loadBountyClaimsConfig({ BOUNTY_CLAIMS_CHANNEL_ID: "800000000000000001" })).toEqual({ channelId: "800000000000000001" });
    expect(() => loadBountyClaimsConfig({ BOUNTY_CLAIMS_CHANNEL_ID: "#bounties" })).toThrow(/BOUNTY_CLAIMS_CHANNEL_ID/);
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

describe("bounty claimed delivery", () => {
  const config = { channelId: "800000000000000001" };

  it("posts each payout once, oldest first, without pinging anyone", async () => {
    const { client, send } = fakeClient();
    const store = storage();
    const second = claim({ id: `bt_${"c3".repeat(16)}`, targetName: "Rabban" });
    const feed = { getClaims: vi.fn().mockResolvedValue({ claims: [claim(), second], url: BOARD }) };
    const service = new BountyClaimPostService(client, feed, store, config, { warn: vi.fn(), error: vi.fn() });
    expect(await service.run()).toBe(2);
    expect(await service.run()).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0]).toMatchObject({ allowedMentions: { parse: [] } });
    expect(String(send.mock.calls[1][0].content)).toContain("Rabban");
    expect([...store.sent]).toEqual([`bounty-claim:${claim().id}`, `bounty-claim:${second.id}`]);
  });

  it("refuses a channel outside the served servers and logs feed failures once", async () => {
    const foreign = fakeClient("700000000000000001");
    const warn = vi.fn();
    const feed = { getClaims: vi.fn().mockResolvedValue({ claims: [claim()], url: null }) };
    expect(await new BountyClaimPostService(foreign.client, feed, storage(), config, { warn, error: vi.fn() }).run()).toBe(0);
    expect(foreign.send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();

    const error = vi.fn();
    const failing = new BountyClaimPostService(fakeClient().client, { getClaims: vi.fn().mockRejectedValue(new Error("HTTP 404")) }, storage(), config, { warn: vi.fn(), error });
    await failing.run();
    await failing.run();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("does not read the channel when nothing was paid out", async () => {
    const { client } = fakeClient();
    const feed = { getClaims: vi.fn().mockResolvedValue({ claims: [], url: BOARD }) };
    await new BountyClaimPostService(client, feed, storage(), config, { warn: vi.fn(), error: vi.fn() }).run();
    expect(client.channels.fetch).not.toHaveBeenCalled();
  });
});
