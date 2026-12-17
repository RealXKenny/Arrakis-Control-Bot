import { describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { readGameChatWarningKinds, type GameChatWarningKind } from "../../../src/infrastructure/config/gameChatWarnings.js";
import { buildGameChatWarning, formatIn, safeGameChatWarningKinds, sendGameChatWarning } from "../../../src/modules/world/gameChatWarnings.js";

const NOW = Date.parse("2026-12-15T08:00:00Z");
const MIN = 60_000;
const kinds = (...list: GameChatWarningKind[]) => new Set(list);

describe("game chat warnings (#92)", () => {
  it("reads which kinds are on", () => {
    expect([...readGameChatWarningKinds({})]).toEqual(["storm", "wipe", "reboot"]);
    expect([...readGameChatWarningKinds({ GAME_CHAT_WARNINGS: " Storm, reboot " })]).toEqual(["storm", "reboot"]);
    expect(readGameChatWarningKinds({ GAME_CHAT_WARNINGS: "off" }).size).toBe(0);
    expect(() => readGameChatWarningKinds({ GAME_CHAT_WARNINGS: "storm,quake" })).toThrow("unknown: quake");
    expect(safeGameChatWarningKinds({ GAME_CHAT_WARNINGS: "quake" }).size).toBe(0);
  });

  it("writes plain relative times for game chat", () => {
    expect([formatIn(30_000), formatIn(MIN), formatIn(30 * MIN), formatIn(60 * MIN), formatIn(75 * MIN), formatIn(12 * 60 * MIN)]).toEqual(["in 1 minute", "in 1 minute", "in 30 minutes", "in 1 hour", "in 1 hour 15 minutes", "in 12 hours"]);
  });

  it("builds storm lines with or without the wipe", () => {
    const storm = { source: "storm" as const, start: NOW + 60 * MIN, wipe: NOW + 90 * MIN };
    expect(buildGameChatWarning(storm, kinds("storm", "wipe"), NOW)).toBe("Coriolis storm warning: the storm arrives in 1 hour. Head for shelter; the Deep Desert is wiped in 1 hour 30 minutes: get your vehicles and loot out.");
    expect(buildGameChatWarning(storm, kinds("storm"), NOW)).toBe("Coriolis storm warning: the storm arrives in 1 hour. Head for shelter and secure your vehicles.");
    expect(buildGameChatWarning(storm, kinds("wipe"), NOW)).toBe("Deep Desert wipe warning: the Deep Desert is wiped in 1 hour 30 minutes: get your vehicles and loot out.");
    expect(buildGameChatWarning({ source: "storm", start: NOW + 60 * MIN }, kinds("wipe", "reboot"), NOW)).toBeNull();
  });

  it("builds reboot lines and the weekly wipe reboot", () => {
    const daily = { source: "reboot" as const, at: NOW + 5 * MIN, wipe: false };
    const weekly = { ...daily, wipe: true };
    expect(buildGameChatWarning(daily, kinds("reboot"), NOW)).toBe("Server reboot in 5 minutes. Finish up and log out somewhere safe; the server is back a few minutes later.");
    expect(buildGameChatWarning(daily, kinds("storm", "wipe"), NOW)).toBeNull();
    expect(buildGameChatWarning(weekly, kinds("reboot", "wipe"), NOW)).toContain("Server reboot and Deep Desert wipe in 5 minutes.");
    expect(buildGameChatWarning(weekly, kinds("reboot"), NOW)).toContain("Server reboot in 5 minutes.");
    expect(buildGameChatWarning(weekly, kinds("wipe"), NOW)).toBe("Deep Desert wipe at the server reboot in 5 minutes: get your vehicles and loot out.");
  });

  it("sends to every bridged map once and never throws", async () => {
    const sayInGame = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Chat bridge offline."));
    const client = { chatBridge: { gameMaps: () => ["HaggaBasin.0", "DeepDesert_1.0"], sayInGame } } as unknown as Client;
    const warning = { source: "reboot" as const, at: NOW + 30 * MIN, wipe: false };
    expect(await sendGameChatWarning(client, warning, NOW, kinds("reboot"))).toBe(1);
    expect(sayInGame).toHaveBeenCalledTimes(2);
    expect(await sendGameChatWarning({} as Client, warning, NOW, kinds("reboot"))).toBe(0);
    expect(await sendGameChatWarning(client, warning, NOW, kinds())).toBe(0);
    expect(sayInGame).toHaveBeenCalledTimes(2);
  });
});
