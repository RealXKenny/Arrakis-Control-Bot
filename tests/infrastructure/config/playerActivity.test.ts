import { describe, expect, it } from "vitest";

import { readPlayerActivityConfig } from "../../../src/infrastructure/config/playerActivity.js";

const listChannelId = "123456789012345678";
const countChannelId = "223456789012345678";

describe("live player list settings", () => {
  it("is off without channels and defaults to a 2-minute check and 60 slots", () => {
    expect(readPlayerActivityConfig({})).toBeNull();
    expect(readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: listChannelId })).toEqual({ listChannelId, countChannelId: null, refreshMinutes: 2, maxPlayers: 60, countChannelName: null, hiddenPlayers: [] });
    expect(readPlayerActivityConfig({ PLAYER_COUNT_CHANNEL_ID: ` ${countChannelId} `, SERVER_MAX_PLAYERS: "40", PLAYER_LIST_REFRESH_MINUTES: "5", PLAYER_COUNT_CHANNEL_NAME: "Online {online}/{max}" }))
      .toEqual({ listChannelId: null, countChannelId, refreshMinutes: 5, maxPlayers: 40, countChannelName: "Online {online}/{max}", hiddenPlayers: [] });
  });

  it("reads hidden characters as a lowercased list without blanks or repeats", () => {
    expect(readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: listChannelId, PLAYER_LIST_HIDDEN_PLAYERS: " Test Alt, ,123,test alt " })?.hiddenPlayers).toEqual(["test alt", "123"]);
    const tooMany = Array.from({ length: 101 }, (_, index) => `p${index}`).join(",");
    expect(() => readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: listChannelId, PLAYER_LIST_HIDDEN_PLAYERS: tooMany })).toThrow("PLAYER_LIST_HIDDEN_PLAYERS");
  });

  it("rejects wrong values", () => {
    expect(() => readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: "general" })).toThrow("PLAYER_LIST_CHANNEL_ID");
    expect(() => readPlayerActivityConfig({ PLAYER_COUNT_CHANNEL_ID: "12" })).toThrow("PLAYER_COUNT_CHANNEL_ID");
    expect(() => readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: listChannelId, PLAYER_LIST_REFRESH_MINUTES: "0" })).toThrow("PLAYER_LIST_REFRESH_MINUTES");
    expect(() => readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: listChannelId, PLAYER_LIST_REFRESH_MINUTES: "1.5" })).toThrow("PLAYER_LIST_REFRESH_MINUTES");
    expect(() => readPlayerActivityConfig({ PLAYER_LIST_CHANNEL_ID: listChannelId, SERVER_MAX_PLAYERS: "0" })).toThrow("SERVER_MAX_PLAYERS");
    expect(() => readPlayerActivityConfig({ PLAYER_COUNT_CHANNEL_ID: countChannelId, PLAYER_COUNT_CHANNEL_NAME: "Players {max}" })).toThrow("{online}");
    expect(() => readPlayerActivityConfig({ PLAYER_COUNT_CHANNEL_ID: countChannelId, PLAYER_COUNT_CHANNEL_NAME: `${"x".repeat(99)}{online}` })).toThrow("100 characters");
  });
});
