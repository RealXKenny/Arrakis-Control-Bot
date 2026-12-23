import { describe, expect, it } from "vitest";

import { assignmentText, circle } from "../../../../src/modules/community/gifts/giftActions.js";

describe("gift exchange", () => {
  it("matches everyone once and never with themselves", () => {
    const ids = ["1", "2", "3", "4", "5"];
    for (let run = 0; run < 50; run += 1) {
      const pairs = circle(ids);
      expect([...pairs.keys()].sort()).toEqual(ids);
      expect([...pairs.values()].sort()).toEqual(ids);
      for (const [giver, recipient] of pairs) expect(recipient).not.toBe(giver);
    }
  });

  it("shows the recipient's wishlist, not the giver's", () => {
    const entries = [
      { userId: "1", wishlist: "a sword", recipientId: "2" },
      { userId: "2", wishlist: "a hat", recipientId: "1" },
    ];
    expect(assignmentText(entries[0]!, entries)).toBe("You are giving to <@2>.\nTheir wishlist: a hat");
  });
});
