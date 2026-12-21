import { describe, expect, it, vi } from "vitest";
import { MessageFlags, PermissionFlagsBits, PermissionsBitField, type ButtonInteraction } from "discord.js";

import { handleNewAccountButton } from "../../../../src/modules/moderation/newAccounts/newAccountButtons.js";

vi.mock("../../../../src/client/logger.js", () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }) }));

const target = "423456789012345678";
const channel = "323456789012345678";

function fixture(action: "approve" | "kick", permissions: bigint[]) {
  const approve = vi.fn().mockResolvedValue("approved");
  const kick = vi.fn().mockResolvedValue("kicked");
  const editReply = vi.fn().mockResolvedValue(undefined);
  const deferReply = vi.fn().mockResolvedValue(undefined);
  const interaction = {
    customId: `new-account:${action}:${target}`, channelId: channel, guild: { id: "g", name: "Server", members: {}, channels: {} },
    user: { id: "523456789012345678" }, memberPermissions: new PermissionsBitField(permissions),
    message: { author: { id: "bot" } },
    client: { user: { id: "bot" }, newAccountReview: { config: { reviewChannelId: channel }, approve, kick } }, deferReply, editReply,
  };
  return { interaction, approve, kick, editReply, deferReply, run: () => handleNewAccountButton(interaction as unknown as ButtonInteraction) };
}

describe("new account review buttons (#80)", () => {
  it("approves privately for staff with Moderate Members", async () => {
    const f = fixture("approve", [PermissionFlagsBits.ModerateMembers]);
    await f.run();
    expect(f.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(f.approve).toHaveBeenCalledWith(expect.anything(), target, "523456789012345678", undefined);
    expect(f.editReply).toHaveBeenCalledWith({ content: `<@${target}> is approved and can use the server now.`, allowedMentions: { parse: [] } });
  });

  it("checks the permission for each action at the press", async () => {
    const approve = fixture("approve", [PermissionFlagsBits.KickMembers]);
    await approve.run();
    expect(approve.approve).not.toHaveBeenCalled();
    expect(approve.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Moderate Members") }));
    const kick = fixture("kick", [PermissionFlagsBits.ModerateMembers]);
    await kick.run();
    expect(kick.kick).not.toHaveBeenCalled();
    expect(kick.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Kick Members") }));
  });

  it("refuses copies outside the review channel or not from the bot", async () => {
    const moved = fixture("kick", [PermissionFlagsBits.KickMembers]);
    moved.interaction.channelId = "999999999999999999";
    await moved.run();
    const forged = fixture("kick", [PermissionFlagsBits.KickMembers]);
    forged.interaction.message.author.id = "someone";
    await forged.run();
    for (const f of [moved, forged]) {
      expect(f.kick).not.toHaveBeenCalled();
      expect(f.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: "This review button is no longer available here." }));
    }
  });

  it("kicks and reports a member already reviewed by someone else", async () => {
    const f = fixture("kick", [PermissionFlagsBits.KickMembers]);
    f.kick.mockResolvedValue("not-held");
    await f.run();
    expect(f.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: `<@${target}> was already reviewed.` }));
  });
});
