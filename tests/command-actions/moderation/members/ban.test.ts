import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../src/support/access/staffAccess.js", () => ({ canModerateMember: () => true }));

import { groupedAction } from "../../../../src/command-actions/moderation/members/ban.js";

const createInteraction = (options: { adapter?: unknown; call?: () => Promise<unknown>; bannable?: boolean } = {}) => {
  const order: string[] = [];
  const member = { bannable: options.bannable ?? true, ban: vi.fn(() => { order.push("discord-ban"); return Promise.resolve(); }) };
  const call = vi.fn(() => { order.push("game-ban"); return options.call ? options.call() : Promise.resolve({}); });
  const interaction = {
    user: { id: "staff", tag: "Staff#0001" },
    inGuild: () => true,
    guild: { ownerId: "owner", members: { fetch: vi.fn((id: string) => Promise.resolve(id === "staff" ? { id } : member)) } },
    options: { getUser: () => ({ id: "member-1", tag: "Member#0001" }), getString: () => "Cheating" },
    client: {
      discordAdapter: "adapter" in options ? options.adapter : { getCurrentPlayer: vi.fn(() => { order.push("lookup"); return Promise.resolve({ linked: true, pawnId: 42, characterName: "Feyd" }); }) },
      duneApi: { call },
    },
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
  return { interaction, member, call, order };
};

const replyText = (editReply: ReturnType<typeof vi.fn>): string => JSON.stringify(editReply.mock.calls.at(-1));

describe("/moderation ban", () => {
  it("looks up the linked character, bans on Discord, then bans the character in game", async () => {
    const { interaction, call, order } = createInteraction();
    await groupedAction.execute(interaction as never);
    expect(order).toEqual(["lookup", "discord-ban", "game-ban"]);
    expect(call).toHaveBeenCalledWith("POST", "/api/players/{playerId}/ban", { routeParams: { playerId: "42" }, body: { confirmation: "BAN PLAYER", reason: "Cheating" } });
    expect(replyText(interaction.editReply)).toContain("banned **Feyd** (player 42)");
  });

  it("bans on Discord only when the member has no linked character", async () => {
    const { interaction, member, call } = createInteraction({ adapter: { getCurrentPlayer: () => Promise.resolve({ linked: false }) } });
    await groupedAction.execute(interaction as never);
    expect(member.ban).toHaveBeenCalledTimes(1);
    expect(call).not.toHaveBeenCalled();
    expect(replyText(interaction.editReply)).toContain("Discord ban only");
  });

  it("keeps the Discord ban and tells staff when the game ban fails", async () => {
    const { interaction, member } = createInteraction({ call: () => Promise.reject(new Error("Console unavailable")) });
    await groupedAction.execute(interaction as never);
    expect(member.ban).toHaveBeenCalledTimes(1);
    expect(replyText(interaction.editReply)).toContain("/ban-player player-id:42");
  });

  it("does not touch the game server when the Discord ban is refused", async () => {
    const { interaction, member, call } = createInteraction({ bannable: false });
    await groupedAction.execute(interaction as never);
    expect(member.ban).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });
});
