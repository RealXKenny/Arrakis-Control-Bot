import { describe, expect, it, vi } from "vitest";
import { banLinkedCharacter, describeGameBan, findLinkedCharacter } from "../../../../src/modules/moderation/game-ban/linkedCharacterBan.js";

const adapterWith = (result: unknown) => ({ getCurrentPlayer: vi.fn(() => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result))) });

describe("findLinkedCharacter", () => {
  it("asks the adapter for the banned member and prefers the pawn ID like the dashboard", async () => {
    const adapter = adapterWith({ linked: true, pawnId: 123, controllerId: 456, characterName: "Paul" });
    await expect(findLinkedCharacter(adapter as never, "member-1")).resolves.toEqual({ status: "linked", playerId: "123", characterName: "Paul" });
    expect(adapter.getCurrentPlayer).toHaveBeenCalledWith({ userId: "member-1", commandName: "moderation-ban" });
  });

  it("falls back to the controller ID", async () => {
    await expect(findLinkedCharacter(adapterWith({ linked: true, pawnId: null, controllerId: "789" }) as never, "m")).resolves.toMatchObject({ playerId: "789", characterName: null });
  });

  it.each([[null], [{ linked: false }], [{}]])("reports no link for %j", async (state) => {
    await expect(findLinkedCharacter(adapterWith(state) as never, "m")).resolves.toEqual({ status: "not-linked" });
  });

  it("is unavailable without player linking, with a non-numeric ID or when the adapter fails", async () => {
    await expect(findLinkedCharacter(null, "m")).resolves.toMatchObject({ status: "unavailable" });
    await expect(findLinkedCharacter(adapterWith({ linked: true, pawnId: "abc" }) as never, "m")).resolves.toMatchObject({ status: "unavailable" });
    await expect(findLinkedCharacter(adapterWith(new Error("adapter down")) as never, "m")).resolves.toEqual({ status: "unavailable", detail: "adapter down" });
  });
});

describe("banLinkedCharacter", () => {
  it("sends the Console ban once with the confirmation and reason", async () => {
    const duneApi = { call: vi.fn().mockResolvedValue({ message: "ok" }) };
    const result = await banLinkedCharacter(duneApi, { status: "linked", playerId: "123", characterName: "Paul" }, "Cheating");
    expect(result).toEqual({ status: "banned", playerId: "123", characterName: "Paul" });
    expect(duneApi.call).toHaveBeenCalledTimes(1);
    expect(duneApi.call).toHaveBeenCalledWith("POST", "/api/players/{playerId}/ban", { routeParams: { playerId: "123" }, body: { confirmation: "BAN PLAYER", reason: "Cheating" } });
  });

  it("does not call the Console without a linked character", async () => {
    const duneApi = { call: vi.fn() };
    await expect(banLinkedCharacter(duneApi, { status: "not-linked" }, "x")).resolves.toEqual({ status: "not-linked" });
    expect(duneApi.call).not.toHaveBeenCalled();
  });

  it("reports a Console failure without throwing or retrying", async () => {
    const duneApi = { call: vi.fn().mockRejectedValue(new Error("HTTP 500")) };
    await expect(banLinkedCharacter(duneApi, { status: "linked", playerId: "1", characterName: null }, "x")).resolves.toEqual({ status: "failed", playerId: "1", characterName: null, detail: "HTTP 500" });
    expect(duneApi.call).toHaveBeenCalledTimes(1);
  });
});

describe("describeGameBan", () => {
  it("names the character, escaping Markdown, and tells staff how to finish a failed ban", () => {
    expect(describeGameBan({ status: "banned", playerId: "1", characterName: "*Paul*" })).toBe("**Game server:** banned **\\*Paul\\*** (player 1)");
    expect(describeGameBan({ status: "not-linked" })).toContain("Discord ban only");
    expect(describeGameBan({ status: "failed", playerId: "9", characterName: null, detail: "HTTP 500" })).toContain("/ban-player player-id:9");
    expect(describeGameBan({ status: "unavailable", detail: "Player linking is not set up." })).toContain("/ban-player");
  });
});
