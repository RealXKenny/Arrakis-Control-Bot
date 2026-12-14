import { describe, expect, it, vi } from "vitest";

const render = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../../../src/modules/players/leaderboard/solariLeaderboardBrowser.js", () => ({ renderSolariLeaderboard: render }));

import { execute, targetPage } from "../../../src/interaction-handlers/leaderboard/navigation/leaderboard-page-button.js";
import { createLeaderboardSession } from "../../../src/modules/players/leaderboard/solariLeaderboardSessions.js";

function click(customId: string, userId = "1") {
  return { customId, user: { id: userId, tag: `member${userId}` }, reply: vi.fn(), deferReply: vi.fn(), deferUpdate: vi.fn() };
}

describe("leaderboard page buttons", () => {
  it("works out the page asked for", () => {
    expect(targetPage("first", 4, 9)).toBe(1);
    expect(targetPage("previous", 1, 9)).toBe(1);
    expect(targetPage("next", 4, 9)).toBe(5);
    expect(targetPage("next", 9, 9)).toBe(9);
    expect(targetPage("last", 1, 9)).toBe(9);
  });

  it("pages the owner's reply in place", async () => {
    const session = createLeaderboardSession({ ownerId: "1", requestedBy: "member1", kind: "ice", page: 2 });
    session.totalPages = 5;
    const interaction = click(`leaderboard-page:${session.id}:next:ice:2`);
    await execute(interaction as never);
    expect(interaction.deferUpdate).toHaveBeenCalled();
    expect(session.page).toBe(3);
    expect(render).toHaveBeenLastCalledWith(interaction, session);
  });

  it("gives anyone else, and anyone on a live post, a private copy at the page they asked for", async () => {
    const session = createLeaderboardSession({ ownerId: "1", requestedBy: "member1", kind: "pvp" });
    const other = click(`leaderboard-page:${session.id}:next:pvp:3`, "2");
    await execute(other as never);
    expect(other.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(render.mock.lastCall?.[1]).toMatchObject({ ownerId: "2", kind: "pvp", page: 4 });
    expect(render.mock.lastCall?.[2]).toBe(true);

    const live = click("leaderboard-page:live:last:builders:1", "3");
    await execute(live as never);
    expect(render.mock.lastCall?.[1]).toMatchObject({ ownerId: "3", kind: "builders", page: 99_999 });
  });

  it("keeps the old message for buttons from before 2.0.20", async () => {
    const interaction = click("leaderboard-page:gone:next");
    await execute(interaction as never);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: "This leaderboard has expired. Run `/leaderboard` to open a new one." }));
  });
});
