import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../src/support/access/staffAccess.js", () => ({ hasStaffRole: (member: { id?: string } | null) => member?.id === "staff" }));

import { execute } from "../../../../src/interaction-handlers/community/lfg/lfg-button.js";

const open = { id: 4, hostId: "host", closed: false };

function click<T extends Record<string, unknown>>(customId: string, userId: string, service: T, manageMessages = false) {
  return {
    customId,
    guildId: "g",
    user: { id: userId },
    member: { id: userId },
    inCachedGuild: () => true,
    memberPermissions: { has: () => manageMessages },
    client: { lfg: { refresh: vi.fn(() => Promise.resolve()), ...service } },
    reply: vi.fn(),
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
}

describe("group post buttons (#51)", () => {
  it("joins, refreshes the post and answers privately", async () => {
    const join = vi.fn(() => Promise.resolve({ kind: "joined", post: open }));
    const interaction = click("lfg-join:4", "member", { join });
    await execute(interaction as never);
    expect(join).toHaveBeenCalledWith("g", 4, "member");
    expect(interaction.client.lfg.refresh).toHaveBeenCalledWith(open);
    expect(interaction.editReply).toHaveBeenCalledWith({ content: "You're in the group." });
  });

  it("does not edit the post when nothing changed", async () => {
    const interaction = click("lfg-leave:4", "host", { leave: vi.fn(() => Promise.resolve({ kind: "host", post: open })) });
    await execute(interaction as never);
    expect(interaction.client.lfg.refresh).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith({ content: expect.stringContaining("Press Close") });
  });

  it("lets only the host, staff or Manage Messages close the group", async () => {
    const service = () => ({ get: vi.fn(() => Promise.resolve(open)), close: vi.fn(() => Promise.resolve({ ...open, closed: true })) });
    const stranger = click("lfg-close:4", "member", service());
    await execute(stranger as never);
    expect(stranger.client.lfg.close).not.toHaveBeenCalled();
    expect(stranger.editReply).toHaveBeenCalledWith({ content: "Only the host or staff can close this group." });
    for (const allowed of [click("lfg-close:4", "host", service()), click("lfg-close:4", "staff", service()), click("lfg-close:4", "member", service(), true)]) {
      await execute(allowed as never);
      expect(allowed.client.lfg.close).toHaveBeenCalledWith("g", 4);
      expect(allowed.editReply).toHaveBeenCalledWith({ content: "The group is closed." });
    }
  });
});
