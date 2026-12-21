import { describe, expect, it } from "vitest";

import { countdown, memberGoalFor, nextMilestone, progressBar, serverStateFromOverall, statCounterName, timeName, type StatValues } from "../../../../src/modules/community/stat-counters/statCounterNames.js";
import { timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline.js";

const values: StatValues = { serverState: "online", playersOnline: 12, members: 1234, membersOnline: 87, presence: null, messages7d: 806, boosts: 7, storm: null };
const options = { language: "en" as const, timeZone: "UTC", maxPlayers: 60, memberGoal: null, now: Date.UTC(2026, 11, 11, 9, 7) };

describe("stat counter names", () => {
  it("names every counter from its number", () => {
    expect(statCounterName("time", values, options)).toBe("🕘 9:00 AM UTC");
    expect(statCounterName("status", values, options)).toBe("🟢 Server online");
    expect(statCounterName("players", values, options)).toBe("🎮 Players online: 12/60");
    expect(statCounterName("members", values, options)).toBe("👥 Members: 1,234");
    expect(statCounterName("goal", values, options)).toBe("📈 ▰▰▰▰▰▰▰▰▱▱ 266 members until 1.5K");
    expect(statCounterName("online", values, options)).toBe("💬 Members online: 87");
    expect(statCounterName("messages", values, options)).toBe("✉️ Messages (7 days): 806");
    expect(statCounterName("boosts", values, options)).toBe("💎 Boosts: 7");
  });

  it("follows the server's language", () => {
    expect(statCounterName("members", values, { ...options, language: "de" })).toBe("👥 Mitglieder: 1.234");
    expect(statCounterName("status", { ...values, serverState: "offline" }, { ...options, language: "fr" })).toBe("🔴 Serveur hors ligne");
    expect(statCounterName("players", values, { ...options, language: "es" })).toBe("🎮 Jugadores en línea: 12/60");
  });

  it("leaves a counter whose number hasn't been read without a name, so it keeps its last one", () => {
    const empty: StatValues = { serverState: null, playersOnline: null, members: null, membersOnline: null, presence: null, messages7d: null, boosts: null, storm: null };
    for (const key of ["status", "players", "members", "goal", "online", "messages", "boosts", "storm"] as const) expect(statCounterName(key, empty, options)).toBeNull();
    expect(statCounterName("time", empty, options)).not.toBeNull();
  });

  it("counts down to the storm with the same stages as /storm", () => {
    const HOUR = 3_600_000;
    // Tuesday 10:00 UTC wipe: warning 16 h 1 min before, build-up 10 h 1 min before, peak 61 min before.
    const wipe = Date.UTC(2026, 11, 15, 10, 0);
    const storm = timelineFromWipe(wipe, "schedule", wipe - 3 * 24 * HOUR);
    const at = (now: number) => statCounterName("storm", { ...values, storm: timelineFromWipe(wipe, "schedule", now) }, { ...options, now });
    expect(statCounterName("storm", { ...values, storm }, { ...options, now: storm.buildUpAt - 2 * 24 * HOUR - 5 * HOUR - 59 * 60_000 })).toBe("🌪️ Storm in 2d 5h");
    expect(at(storm.warningAt + 60_000)).toBe("⚠️ Storm in 5h 50m");
    expect(at(storm.buildUpAt + 60_000)).toBe("🔴 Deep Desert wipe in 10h 0m");
    expect(at(wipe - 25 * 60_000)).toBe("🔴 Deep Desert wipe in 20m");
    // After the wipe /storm already looks at next week's storm, with this wipe as the last one.
    const next = timelineFromWipe(wipe + 7 * 24 * HOUR, "schedule", wipe + HOUR);
    expect(statCounterName("storm", { ...values, storm: next }, { ...options, now: wipe + HOUR })).toBe("🟢 Deep Desert reset");
    expect(statCounterName("storm", { ...values, storm }, { ...options, language: "de", now: storm.warningAt + 60_000 })).toBe("⚠️ Sturm in 5h 50m");
  });

  it("rounds the storm countdown down to hours past a day and to 10 minutes under one", () => {
    expect(countdown(26 * 3_600_000 + 59 * 60_000)).toBe("1d 2h");
    expect(countdown(3_600_000 + 19 * 60_000)).toBe("1h 10m");
    expect(countdown(9 * 60_000)).toBe("0m");
    expect(countdown(-5)).toBe("0m");
  });

  it("shows the clock in 10-minute steps, in the configured time zone, with a matching clock face", () => {
    expect(timeName(Date.UTC(2026, 11, 11, 9, 59), "UTC", "en")).toBe("🕤 9:50 AM UTC");
    expect(timeName(Date.UTC(2026, 11, 11, 0, 5), "UTC", "en")).toBe("🕛 12:00 AM UTC");
    expect(timeName(Date.UTC(2026, 11, 11, 14, 30), "America/New_York", "en")).toBe("🕤 9:30 AM EST");
  });

  it("aims the members goal at the next round number, or the configured goal while it is ahead", () => {
    expect(nextMilestone(0)).toBe(10);
    expect(nextMilestone(9)).toBe(10);
    expect(nextMilestone(10)).toBe(20);
    expect(nextMilestone(734)).toBe(750);
    expect(nextMilestone(1234)).toBe(1500);
    expect(nextMilestone(13_855)).toBe(15_000);
    expect(memberGoalFor(300, 500)).toBe(500);
    expect(memberGoalFor(500, 500)).toBe(550);
    expect(statCounterName("goal", { ...values, members: 300 }, { ...options, memberGoal: 500 })).toBe("📈 ▰▰▰▰▰▰▱▱▱▱ 200 members until 500");
  });

  it("draws the members goal progress bar, full only once the goal is reached", () => {
    expect(progressBar(0, 50)).toBe("▱▱▱▱▱▱▱▱▱▱");
    expect(progressBar(48, 50)).toBe("▰▰▰▰▰▰▰▰▰▱");
    expect(progressBar(49.9, 50)).toBe("▰▰▰▰▰▰▰▰▰▱");
    expect(progressBar(50, 50)).toBe("▰▰▰▰▰▰▰▰▰▰");
    expect(progressBar(80, 50)).toBe("▰▰▰▰▰▰▰▰▰▰");
    expect(progressBar(-5, 50)).toBe("▱▱▱▱▱▱▱▱▱▱");
    expect(progressBar(5, 0)).toBe("▱▱▱▱▱▱▱▱▱▱");
    expect(statCounterName("goal", { ...values, members: 48 }, { ...options, memberGoal: 50 })).toBe("📈 ▰▰▰▰▰▰▰▰▰▱ 2 members until 50");
  });

  it("splits the online counter by status when presences are known", () => {
    const presence = { online: 8, idle: 1, dnd: 1, offline: 1_230 };
    expect(statCounterName("online", { ...values, presence }, options)).toBe("🟢 8 · 🌙 1 · ⛔ 1 · ⚫ 1,230");
    expect(statCounterName("online", { ...values, presence }, { ...options, language: "de" })).toBe("🟢 8 · 🌙 1 · ⛔ 1 · ⚫ 1.230");
  });

  it("reads the Console's overall word as a server state", () => {
    expect(serverStateFromOverall("READY")).toBe("online");
    expect(serverStateFromOverall(" running ")).toBe("online");
    expect(serverStateFromOverall("STARTING")).toBe("starting");
    expect(serverStateFromOverall("Updating")).toBe("starting");
    expect(serverStateFromOverall("STOPPED")).toBe("offline");
    expect(serverStateFromOverall("NOT READY")).toBe("offline");
    expect(serverStateFromOverall("")).toBe("unknown");
    expect(serverStateFromOverall(undefined)).toBe("unknown");
  });

  it("keeps every name under Discord's 100-character limit", () => {
    const huge = { ...values, members: 99_999_999, membersOnline: 99_999_999, messages7d: 99_999_999 };
    for (const key of ["time", "status", "players", "members", "goal", "online", "messages", "boosts"] as const) {
      for (const language of ["en", "de", "ja", "ru"] as const) {
        expect(Array.from(statCounterName(key, huge, { ...options, language }) ?? "").length).toBeLessThanOrEqual(100);
      }
    }
  });
});
