import { describe, expect, it, vi } from "vitest";

import { RateLimitedInteractionHandler } from "../../src/support/interactions/RateLimitedInteractionHandler.js";

const run = (error: unknown) => {
  const warn = vi.fn();
  const handler = {
    container: { client: { interactionRateLimiter: { allow: () => true } }, logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } },
    handle: () => Promise.reject(error),
  };
  const interaction = { id: "1", customId: "duel:d", user: { id: "2" }, isButton: () => true, isAnySelectMenu: () => false, isModalSubmit: () => false, isChatInputCommand: () => false, isContextMenuCommand: () => false, isAutocomplete: () => false };
  return { warn, done: RateLimitedInteractionHandler.prototype.run.call(handler as never, interaction as never) };
};

describe("button presses Discord has already dropped", () => {
  it("are logged as a warning instead of failing the handler", async () => {
    const { warn, done } = run(Object.assign(new Error("Unknown interaction"), { code: 10062 }));
    await expect(done).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("do not hide other errors", async () => {
    await expect(run(new Error("boom")).done).rejects.toThrow("boom");
  });
});
