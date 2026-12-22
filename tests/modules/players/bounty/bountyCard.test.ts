import { describe, expect, it } from "vitest";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";
import type { Bounty, BountyBoard, OwnBounty } from "../../../../src/infrastructure/http/dashboard/DashboardBountyClient.js";
import { bountyBoardBody, bountyKey, collectBody, ownBountiesBody, ownBountyChoices, postedBody } from "../../../../src/modules/players/bounty/bountyCard.js";

const URL = "https://dashboard.example.com/pvp?tab=bounties";
const bounty = (over: Partial<Bounty> = {}): Bounty => ({
  id: "bt_0123456789abcdef0123456789abcdef",
  targetName: "Feyd",
  amount: "10000",
  state: "open",
  createdAt: 1_765_540_800_000,
  expiresAt: 1_766_145_600_000,
  kill: null,
  claimedAt: null,
  mine: false,
  posterName: null,
  collectable: false,
  ...over,
});
const limits = { min: 1000, maxActive: 5, days: 7, claimHours: 24, cooldownHours: 24 };
const board = (over: Partial<BountyBoard> = {}): BountyBoard => ({ bankOpen: true, linked: true, board: [], mine: [], limits, ...over });

describe("bounty board card", () => {
  it("lists open bounties with their end time and won ones with the killer", () => {
    const body = bountyBoardBody(board({
      board: [bounty(), bounty({ targetName: "Rab*ban", state: "won", kill: { at: 1_765_544_400_000, killerName: "Paul" }, collectable: true })],
    }), URL);
    expect(body).toContain("• **Feyd**: 10,000 Solaris · ends <t:1766145600:R>");
    expect(body).toContain("• **Rab\\*ban**: 10,000 Solaris · killed by Paul <t:1765544400:R> · **yours to collect**");
    expect(body).toContain(URL);
  });

  it("says when the board is empty, the bank is closed or the character is not linked", () => {
    expect(bountyBoardBody(board(), URL)).toContain("No bounties are up right now.");
    expect(bountyBoardBody(board({ bankOpen: false }), URL)).toContain("bounties are paused");
    expect(bountyBoardBody(board({ linked: false }), URL)).toContain("Link your game character");
  });

  it("shows at most ten bounties and points at the rest", () => {
    const many = Array.from({ length: 12 }, (_, index) => bounty({ targetName: `Target ${index}` }));
    const body = bountyBoardBody(board({ board: many }), URL);
    expect(body).toContain("Target 9");
    expect(body).not.toContain("Target 10");
    expect(body).toContain("And 2 more on the dashboard.");
  });

  it("sums what was collected and passes refusals through", () => {
    const { body, ok } = collectBody(
      [bounty({ state: "claimed" }), bounty({ targetName: "Rabban", amount: "2500", state: "claimed" })],
      [{ targetName: "Glossu", code: "SAME_GUILD", error: "You are in the same guild as the target." }],
      URL,
    );
    expect(ok).toBe(true);
    expect(body).toContain("**12,500 Solaris** were paid into your player bank.");
    expect(body).toContain("• Glossu: You are in the same guild as the target.");
    expect(collectBody([], [], URL).ok).toBeNull();
    expect(collectBody([], [{ targetName: "X", code: "BOUNTY_COOLDOWN", error: "Wait." }], URL).ok).toBe(false);
  });

  it("offers only the member's own open bounties to cancel, and keys a post by its interaction", () => {
    const choices = ownBountyChoices([bounty({ mine: true }), bounty({ mine: true, state: "won" }), bounty()], "fe");
    expect(choices).toEqual([{ name: "Feyd: 10,000 Solaris", value: "bt_0123456789abcdef0123456789abcdef" }]);
    expect(bountyKey("1234567890")).toBe("discord-1234567890");
    expect(postedBody(bounty(), URL)).toContain("**10,000 Solaris** on **Feyd**");
  });
});

describe("/bounty mine card", () => {
  const own = (over: Partial<OwnBounty> = {}): OwnBounty => ({ ...bounty({ mine: true }), endedAt: null, endReason: null, ...over });

  it("lists running bounties first and says how each finished one ended", () => {
    const body = ownBountiesBody([
      own(),
      own({ targetName: "Rabban", state: "cancelled", endedAt: 1_765_627_200_000, endReason: "poster" }),
      own({ targetName: "Piter", state: "expired", endReason: "expired" }),
      own({ targetName: "Iakin", state: "claimed", endedAt: 1_765_627_200_000 }),
    ], 6, URL);
    expect(body.indexOf("**Running**")).toBeLessThan(body.indexOf("**Finished**"));
    expect(body).toContain("• **Rabban**: 10,000 Solaris · taken down by you <t:1765627200:R>, refunded");
    expect(body).toContain("• **Piter**: 10,000 Solaris · ran out, refund on the way");
    expect(body).toContain("• **Iakin**: 10,000 Solaris · collected <t:1765627200:R>");
    expect(body).toContain("-# And 2 more on the dashboard.");
  });

  it("points at /bounty post when there are none", () => {
    expect(ownBountiesBody([], 0, URL)).toContain("`/bounty post`");
  });

  it("translates every finished line", () => {
    const line = ownBountiesBody([own({ state: "cancelled", endedAt: 1_765_627_200_000, endReason: "staff" })], 1, URL);
    expect(translate("de", line)).toContain("vom Team entfernt <t:1765627200:R>, erstattet");
  });
});

