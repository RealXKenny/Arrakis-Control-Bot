import { container } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ADAPTER_UNAVAILABLE_MESSAGE, replyLinkingNotSetUp } from "../../../src/support/interactions/adapterFailureReply.js";
import { playerUnlinkHandler } from "../../../src/interaction-handlers/players/linking/player-unlink-button.js";

/** Found by the interaction smoke test (#62): linking buttons threw when the Discord Adapter was not configured. */
describe("replyLinkingNotSetUp", () => {
  const originalLogger = container.logger;
  const originalClient = container.client;
  afterEach(() => {
    Object.assign(container, { logger: originalLogger, client: originalClient });
  });

  function interaction(state: { deferred?: boolean; replied?: boolean } = {}) {
    const warn = vi.fn();
    Object.assign(container, { logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() } });
    return {
      warn,
      value: { id: "1", customId: "player-link", user: { id: "2" }, guildId: "3", deferred: false, replied: false, ...state, reply: vi.fn(), editReply: vi.fn() },
    };
  }

  it("answers privately when nothing was sent yet, and logs a warning rather than an error", async () => {
    const { value, warn } = interaction();
    await replyLinkingNotSetUp(value as unknown as ButtonInteraction);
    expect(value.reply).toHaveBeenCalledWith({ content: ADAPTER_UNAVAILABLE_MESSAGE, flags: MessageFlags.Ephemeral });
    expect(value.editReply).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("edits the deferred reply instead of replying twice", async () => {
    const { value } = interaction({ deferred: true });
    await replyLinkingNotSetUp(value as unknown as ButtonInteraction);
    expect(value.editReply).toHaveBeenCalledWith({ content: ADAPTER_UNAVAILABLE_MESSAGE });
    expect(value.reply).not.toHaveBeenCalled();
  });

  it("is what the Unlink button does without an adapter, instead of throwing", async () => {
    const { value } = interaction();
    Object.assign(container, { client: { discordAdapter: undefined } });
    await expect(playerUnlinkHandler.execute(value as unknown as ButtonInteraction)).resolves.toBeUndefined();
    expect(value.reply).toHaveBeenCalledOnce();
  });
});
