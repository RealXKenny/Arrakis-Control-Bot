import { describe, expect, it } from "vitest";

import { BLOCKED_WORD_NOTICE, FLOOD_NOTICE, GameRelayGuard } from "../../../src/modules/chat/gameRelayGuard.js";

describe("GameRelayGuard", () => {
  it("holds back a flood, warns once, and lets the member back after the window", () => {
    const guard = new GameRelayGuard();
    for (let i = 0; i < 5; i += 1) expect(guard.check("c:a", "hi", i)).toEqual({ allowed: true });
    expect(guard.check("c:a", "hi", 5)).toEqual({ allowed: false, notice: FLOOD_NOTICE });
    expect(guard.check("c:a", "hi", 6)).toEqual({ allowed: false, notice: null });
    expect(guard.check("c:b", "hi", 6)).toEqual({ allowed: true });
    expect(guard.check("c:a", "hi", 10_100)).toEqual({ allowed: true });
  });

  it("reads Discord's keyword syntax", () => {
    const blocked = (word: string, text: string) => !new GameRelayGuard(() => [word]).check("k", text).allowed;
    expect(blocked("spam", "No SPAM, please")).toBe(true);
    expect(blocked("spam", "spammer")).toBe(false);
    expect(blocked("spam*", "spammer")).toBe(true);
    expect(blocked("*spam", "antispam")).toBe(true);
    expect(blocked("*a.b*", "xa.by")).toBe(true);
    expect(blocked("*a.b*", "xaaby")).toBe(false);
    expect(blocked("*", "anything")).toBe(false);
    expect(new GameRelayGuard(() => ["bad"]).check("k", "bad")).toEqual({ allowed: false, notice: BLOCKED_WORD_NOTICE });
  });
});
