import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../src/support/access/staffAccess.js", () => ({ hasStaffRole: (member: { id: string }) => member.id === "staff" }));

import { groupedAction } from "../../../../src/command-actions/moderation/members/unban.js";

const createInteraction = (options: { adapter?: unknown; call?: () => Promise<unknown>; banned?: boolean; staff?: string; remove?: () => Promise<unknown> } = {}) => {
  const order: string[] = [];
  const remove = vi.fn((...args: [string, string]) => { void args; order.push("discord-unban"); return options.remove ? options.remove() : Promise.resolve(); });
  const call = vi.fn(() => { order.push("game-unban"); return options.call ? options.call() : Promise.resolve({}); });
  const interaction = {
    user: { id: options.staff ?? "staff", tag: "Staff#0001" },
    inGuild: () => true,
    guild: {
      ownerId: "owner",
      members: { me: { permissions: { has: () => true } }, fetch: vi.fn((id: string) => Promise.resolve({ id })) },
      bans: { fetch: vi.fn(() => (options.banned === false ? Promise.reject(new Error("Unknown Ban")) : Promise.resolve({}))), remove },
    },
    options: { getUser: () => ({ id: "member-1", tag: "Member#0001" }), getString: () => "Appeal accepted" },
    client: {
      discordAdapter: "adapter" in options ? options.adapter : { getCurrentPlayer: vi.fn(() => { order.push("lookup"); return Promise.resolve({ linked: true, pawnId: 42, characterName: "Feyd" }); }) },
      duneApi: { call },
    },
    deferReply: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
  };
  return { interaction, remove, call, order };
};

const replyText = (editReply: ReturnType<typeof vi.fn>): string => JSON.stringify(editReply.mock.calls.at(-1));

describe("/moderation unban", () => {
  it("lifts the linked character's game ban, then the Discord ban with a reason the dashboard shows", async () => {
    const { interaction, call, remove, order } = createInteraction();
    await groupedAction.execute(interaction as never);
    expect(order).toEqual(["lookup", "game-unban", "discord-unban"]);
    expect(call).toHaveBeenCalledWith("DELETE", "/api/players/{playerId}/ban", { routeParams: { playerId: "42" } });
    expect(remove).toHaveBeenCalledWith("member-1", "Appeal accepted · game ban lifted (player 42)");
    expect(replyText(interaction.editReply)).toContain("lifted the ban on **Feyd** (player 42)");
  });

  it("unbans on Discord only when the member has no linked character", async () => {
    const { interaction, call, remove } = createInteraction({ adapter: { getCurrentPlayer: () => Promise.resolve({ linked: false }) } });
    await groupedAction.execute(interaction as never);
    expect(call).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith("member-1", "Appeal accepted · no linked character");
    expect(replyText(interaction.editReply)).toContain("Discord unban only");
  });

  it("still unbans on Discord and tells staff when lifting the game ban fails", async () => {
    const { interaction, remove } = createInteraction({ call: () => Promise.reject(new Error("Console unavailable")) });
    await groupedAction.execute(interaction as never);
    expect(remove).toHaveBeenCalledWith("member-1", "Appeal accepted · game ban NOT lifted (player 42)");
    expect(replyText(interaction.editReply)).toContain("/player actions unban player-id:42");
  });

  it("changes nothing for a member who isn't banned, or for someone without a staff role", async () => {
    const notBanned = createInteraction({ banned: false });
    await groupedAction.execute(notBanned.interaction as never);
    expect(notBanned.call).not.toHaveBeenCalled();
    expect(notBanned.remove).not.toHaveBeenCalled();
    expect(replyText(notBanned.interaction.editReply)).toContain("isn't banned here");

    const member = createInteraction({ staff: "someone" });
    await groupedAction.execute(member.interaction as never);
    expect(member.call).not.toHaveBeenCalled();
    expect(member.remove).not.toHaveBeenCalled();
  });
});
