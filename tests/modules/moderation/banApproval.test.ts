import type { ButtonInteraction } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { BAN_APPROVAL_PREFIX, holdBan, pressBanApproval } from "../../../src/command-actions/moderation/members/ban.js";

const press = (customId: string, userId: string, member: unknown = null) => {
  const reply = vi.fn(() => Promise.resolve());
  const deferUpdate = vi.fn(() => Promise.resolve());
  const interaction = { customId, user: { id: userId }, guild: { id: "g1", ownerId: "owner", members: { fetch: vi.fn(() => Promise.resolve(member)) } }, reply, deferUpdate } as unknown as ButtonInteraction;
  return { interaction, reply, deferUpdate };
};

describe("two-staff bans", () => {
  it("refuses a request that is unknown or expired", async () => {
    const old = holdBan({ guildId: "g1", targetId: "t", requesterId: "a", reason: "spam" }, 0);
    for (const id of [old, "missing"]) {
      const { interaction, reply, deferUpdate } = press(`${BAN_APPROVAL_PREFIX}ok:${id}`, "b");
      await pressBanApproval(interaction);
      expect(reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("no longer waiting") as string }));
      expect(deferUpdate).not.toHaveBeenCalled();
    }
  });

  it("never acts when the member cannot be moderated by the person pressing", async () => {
    const id = holdBan({ guildId: "g1", targetId: "t", requesterId: "a", reason: "spam" });
    const { interaction, reply, deferUpdate } = press(`${BAN_APPROVAL_PREFIX}ok:${id}`, "b");
    await pressBanApproval(interaction);
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("can't act") as string }));
    expect(deferUpdate).not.toHaveBeenCalled();
  });
});
