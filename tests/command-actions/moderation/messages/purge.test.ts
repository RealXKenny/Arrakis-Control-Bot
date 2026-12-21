import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock("@sapphire/framework", () => ({ container: { logger } }));

import { groupedAction } from "../../../../src/command-actions/moderation/messages/purge.js";

type DeferOptions = { flags?: number } | undefined;

/**
 * Simulates a channel where a public deferred reply is a real message that
 * bulkDelete would sweep up, the way Discord behaves in production.
 */
const createInteraction = (options: { bulkDelete?: () => Promise<{ size: number }> } = {}) => {
  let replyDeleted = false;
  let replyIsChannelMessage = false;

  const bulkDelete = vi.fn(
    options.bulkDelete ??
      ((amount: number) => {
        if (replyIsChannelMessage) replyDeleted = true;
        return Promise.resolve({ size: amount });
      }),
  );

  const interaction = {
    guildId: "guild-1",
    channelId: "channel-1",
    guild: { id: "guild-1" },
    user: { id: "user-1", tag: "Staff#0001" },
    inGuild: () => true,
    options: { getInteger: vi.fn(() => 100) },
    channel: { isTextBased: () => true, bulkDelete },
    deferReply: vi.fn((deferOptions: DeferOptions) => {
      replyIsChannelMessage = ((deferOptions?.flags ?? 0) & MessageFlags.Ephemeral) === 0;
      return Promise.resolve();
    }),
    editReply: vi.fn(() => (replyDeleted ? Promise.reject(Object.assign(new Error("Unknown Message"), { code: 10008 })) : Promise.resolve())),
  };

  return { interaction, bulkDelete };
};

const lastCardText = (editReply: ReturnType<typeof vi.fn>): string => JSON.stringify(editReply.mock.calls.at(-1)?.[0]);

describe("/moderation purge", () => {
  beforeEach(() => {
    logger.error.mockClear();
  });

  it("defers ephemerally so the purge cannot delete its own reply", async () => {
    const { interaction, bulkDelete } = createInteraction();

    await expect(groupedAction.execute(interaction as never)).resolves.toBeUndefined();

    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(bulkDelete).toHaveBeenCalledWith(100, true);
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
    expect(lastCardText(interaction.editReply)).toContain("Messages Purged");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("reports a failed bulk delete once without claiming success", async () => {
    const { interaction } = createInteraction({
      bulkDelete: () => Promise.reject(new Error("Missing Permissions")),
    });

    await groupedAction.execute(interaction as never);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
    expect(lastCardText(interaction.editReply)).toContain("Purge Failed");
  });

  it("does not log a failed purge when only the summary reply fails", async () => {
    const { interaction, bulkDelete } = createInteraction();
    interaction.editReply.mockRejectedValueOnce(new Error("network"));

    await expect(groupedAction.execute(interaction as never)).rejects.toThrow("network");

    expect(bulkDelete).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });
});
