import { describe, expect, it, vi } from "vitest";

import { loadBountyBoardConfig } from "../../../../src/infrastructure/config/bountyBoard.js";
import { BountyBoardPanelService, boardBody } from "../../../../src/modules/players/bounty/bountyBoardPanel.js";

const bounty = { targetName: "Rabban", posterName: "Chani", amount: "25000", state: "open" as const, expiresAt: 1_766_000_000_000 };

describe("live bounty board", () => {
  it("is off without a channel", () => {
    expect(loadBountyBoardConfig({})).toBeUndefined();
    expect(() => loadBountyBoardConfig({ BOUNTY_BOARD_CHANNEL_ID: "nope" })).toThrow("BOUNTY_BOARD_CHANNEL_ID");
  });

  it("names the target, the reward and the poster", () => {
    const body = boardBody([bounty], 3);
    expect(body).toContain("Kill Rabban");
    expect(body).toContain("25,000 Solaris");
    expect(body).toContain("Posted by Chani");
    expect(body).toContain("And 2 more");
  });

  it("posts one message and edits it only when the board changes", async () => {
    const edit = vi.fn(() => Promise.resolve(message));
    const message = { edit };
    const send = vi.fn(() => Promise.resolve(message));
    const channel = { guildId: "1", isSendable: () => true, send, messages: { fetch: () => Promise.resolve([]) } };
    const client = { isReady: () => true, allowedGuildIds: ["1"], user: { id: "9" }, channels: { fetch: () => Promise.resolve(channel) } };
    let amount = "25000";
    const source = { list: () => Promise.resolve({ bounties: [{ ...bounty, amount }], total: 1, url: "https://example.test/pvp" }) };
    const board = new BountyBoardPanelService(client as never, source, { channelId: "2" }, { warn: vi.fn(), error: vi.fn() });
    expect(await board.run()).toBe(true);
    expect(await board.run()).toBe(false);
    amount = "30000";
    expect(await board.run()).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(edit).toHaveBeenCalledTimes(1);
  });
});
