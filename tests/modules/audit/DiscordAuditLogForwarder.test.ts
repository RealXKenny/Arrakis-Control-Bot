import { describe, expect, it } from "vitest";

import { isAutomatedAction } from "../../../src/modules/audit/DiscordAuditLogForwarder.js";

const BOT = "111111111111111111";
const MEMBER = "333333333333333333";

describe("isAutomatedAction", () => {
  it("skips anything this bot did, such as channel renames and thread creation", () => {
    expect(isAutomatedAction({ executorId: BOT, executor: { bot: true } }, BOT)).toBe(true);
    expect(isAutomatedAction({ executorId: BOT, executor: null }, BOT)).toBe(true);
  });

  it("skips actions by other bot accounts", () => {
    expect(isAutomatedAction({ executorId: "444444444444444444", executor: { bot: true } }, BOT)).toBe(true);
  });

  it("keeps actions people take", () => {
    expect(isAutomatedAction({ executorId: MEMBER, executor: { bot: false } }, BOT)).toBe(false);
    expect(isAutomatedAction({ executorId: MEMBER, executor: null }, BOT)).toBe(false);
    expect(isAutomatedAction({ executorId: null }, BOT)).toBe(false);
  });

  it("still filters bot accounts before the client user is known", () => {
    expect(isAutomatedAction({ executorId: BOT, executor: { bot: true } }, undefined)).toBe(true);
    expect(isAutomatedAction({ executorId: MEMBER, executor: { bot: false } }, undefined)).toBe(false);
  });
});
