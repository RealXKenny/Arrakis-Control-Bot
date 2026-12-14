import { describe, expect, it, vi } from "vitest";
import { MessageFlags, PermissionFlagsBits, PermissionsBitField, type ButtonInteraction } from "discord.js";
import { handleHoneypotUnban } from "../../../../src/modules/moderation/honeypot/honeypotUnban.js";

vi.mock("../../../../src/client/logger.js", () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn() }) }));

const target = "423456789012345678";
function fixture() {
  const config = { guildId: "123456789012345678", channelId: "223456789012345678", logChannelId: "323456789012345678" };
  const remove = vi.fn().mockResolvedValue(undefined);
  const reply = vi.fn().mockResolvedValue(undefined);
  const editReply = vi.fn().mockResolvedValue(undefined);
  const deferReply = vi.fn().mockResolvedValue(undefined);
  const interaction = {
    customId: `honeypot-unban:${target}`, guildId: config.guildId, channelId: config.logChannelId, guild: { bans: { remove } },
    user: { id: "523456789012345678", username: "mod" }, memberPermissions: new PermissionsBitField([PermissionFlagsBits.BanMembers]),
    message: { author: { id: "bot" }, createdTimestamp: Date.now() - 60_000, reply },
    client: { user: { id: "bot" }, honeypot: { config } }, deferReply, editReply,
  };
  return { interaction, remove, reply, editReply, deferReply, run: () => handleHoneypotUnban(interaction as unknown as ButtonInteraction) };
}

describe("honeypot unban button", () => {
  it("lifts the ban privately and notes who did it in the log without pings", async () => {
    const f = fixture(); await f.run();
    expect(f.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(f.remove).toHaveBeenCalledWith(target, expect.stringContaining("honeypot log"));
    expect(f.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: `<@${target}> is unbanned.` }));
    expect(f.reply).toHaveBeenCalledWith({ content: expect.stringContaining("was unbanned by"), allowedMentions: { parse: [] } });
  });
  it("needs Ban Members at click time", async () => {
    const f = fixture(); f.interaction.memberPermissions = new PermissionsBitField([]);
    await f.run();
    expect(f.remove).not.toHaveBeenCalled();
    expect(f.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Ban Members permission to unban") }));
  });
  it("expires after a day and refuses copies outside the log channel", async () => {
    const old = fixture(); old.interaction.message.createdTimestamp = Date.now() - 25 * 3_600_000; await old.run();
    expect(old.remove).not.toHaveBeenCalled();
    expect(old.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("expired") }));
    for (const change of ["channel", "author", "id"]) {
      const f = fixture();
      if (change === "channel") f.interaction.channelId = "other";
      if (change === "author") f.interaction.message.author.id = "other";
      if (change === "id") f.interaction.customId = "honeypot-unban:nope";
      await f.run(); expect(f.remove).not.toHaveBeenCalled();
    }
  });
  it("explains a member who is no longer banned", async () => {
    const f = fixture(); f.remove.mockRejectedValue(Object.assign(new Error("Unknown Ban"), { code: 10026 }));
    await f.run();
    expect(f.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: `<@${target}> is not banned.` }));
  });
});
