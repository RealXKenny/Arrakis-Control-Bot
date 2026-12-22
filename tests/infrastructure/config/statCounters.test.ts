import { describe, expect, it } from "vitest";

import { readStatCountersConfig } from "../../../src/infrastructure/config/statCounters.js";

const guildId = "123456789012345678";
const otherGuildId = "223456789012345678";
const categoryId = "323456789012345678";

describe("stat counter settings", () => {
  it("is off without counters and fills in the defaults", () => {
    expect(readStatCountersConfig({ GUILD_ID: guildId })).toBeNull();
    expect(readStatCountersConfig({ GUILD_ID: guildId, STAT_COUNTERS: " , " })).toBeNull();
    expect(readStatCountersConfig({ GUILD_ID: guildId, STAT_COUNTERS: "time,players,members" })).toEqual({
      counters: ["time", "players", "members"],
      guildId,
      categoryId: null,
      categoryName: "📊 Server stats",
      memberGoal: null,
      timeZone: "America/New_York",
      refreshMinutes: 5,
      maxPlayers: 60,
    });
  });

  it("keeps the listed order, drops repeats and reads every optional setting", () => {
    expect(readStatCountersConfig({
      GUILD_ID: guildId,
      STAT_COUNTERS: " Goal, members ,goal,STATUS",
      STAT_COUNTERS_GUILD_ID: otherGuildId,
      STAT_COUNTERS_CATEGORY_ID: categoryId,
      STAT_COUNTERS_CATEGORY_NAME: "Crimson Skies stats",
      STAT_COUNTERS_MEMBER_GOAL: "500",
      STAT_COUNTERS_TIME_ZONE: "America/New_York",
      STAT_COUNTERS_REFRESH_MINUTES: "10",
      SERVER_MAX_PLAYERS: "40",
    })).toEqual({
      counters: ["goal", "members", "status"],
      guildId: otherGuildId,
      categoryId,
      categoryName: "Crimson Skies stats",
      memberGoal: 500,
      timeZone: "America/New_York",
      refreshMinutes: 10,
      maxPlayers: 40,
    });
  });

  it("rejects wrong values", () => {
    const base = { GUILD_ID: guildId, STAT_COUNTERS: "members" };
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS: "members,youtube" })).toThrow('unknown counter "youtube"');
    expect(() => readStatCountersConfig({ STAT_COUNTERS: "members" })).toThrow("GUILD_ID");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_GUILD_ID: "main" })).toThrow("STAT_COUNTERS_GUILD_ID");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_CATEGORY_ID: "12" })).toThrow("STAT_COUNTERS_CATEGORY_ID");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_CATEGORY_NAME: "x".repeat(101) })).toThrow("STAT_COUNTERS_CATEGORY_NAME");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_MEMBER_GOAL: "0" })).toThrow("STAT_COUNTERS_MEMBER_GOAL");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_MEMBER_GOAL: "1k" })).toThrow("STAT_COUNTERS_MEMBER_GOAL");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_TIME_ZONE: "Arrakis/Arrakeen" })).toThrow("STAT_COUNTERS_TIME_ZONE");
    expect(() => readStatCountersConfig({ ...base, STAT_COUNTERS_REFRESH_MINUTES: "0" })).toThrow("STAT_COUNTERS_REFRESH_MINUTES");
    expect(() => readStatCountersConfig({ ...base, SERVER_MAX_PLAYERS: "0" })).toThrow("SERVER_MAX_PLAYERS");
  });
});
