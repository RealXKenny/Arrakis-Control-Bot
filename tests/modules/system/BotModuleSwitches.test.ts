import { describe, expect, it, vi } from "vitest";

import type { SwitchStorage } from "../../../src/infrastructure/database/control/BotControlRepository.js";
import { ControlUnsupportedError, type BotControlAnswer } from "../../../src/infrastructure/http/dashboard/DashboardControlClient.js";
import { BotModuleSwitches } from "../../../src/modules/system/BotModuleSwitches.js";

const answer = (revision: number, paused: string[]): BotControlAnswer => ({ revision, updatedAt: null, paused });

function setup(exchange: (report: unknown) => Promise<BotControlAnswer>, saved: { revision: number; paused: string[] } | null = null) {
  const storage = {
    initialize: vi.fn(() => Promise.resolve()),
    load: vi.fn(() => Promise.resolve(saved)),
    save: vi.fn(() => Promise.resolve()),
  } satisfies SwitchStorage;
  const warn = vi.fn();
  const info = vi.fn();
  const switches = new BotModuleSwitches({ exchange: vi.fn(exchange) }, storage, {
    intervalMs: 15_000,
    version: () => "2.0.31",
    configured: () => ({ chatbot: true, "ticket-assistant": false, leveling: true, suggestions: true, "music-requests": true, honeypot: false }),
    warn,
    info,
  });
  return { switches, storage, warn, info };
}

describe("BotModuleSwitches", () => {
  it("runs everything until told otherwise", () => {
    const { switches } = setup(() => Promise.resolve(answer(0, [])));
    expect(switches.isPaused("chatbot")).toBe(false);
    expect(switches.report()).toEqual({
      version: "2.0.31",
      appliedRevision: 0,
      modules: [
        { id: "chatbot", configured: true, running: true },
        { id: "ticket-assistant", configured: false, running: false },
        { id: "leveling", configured: true, running: true },
        { id: "suggestions", configured: true, running: true },
        { id: "music-requests", configured: true, running: true },
        { id: "honeypot", configured: false, running: false },
      ],
    });
  });

  it("applies the dashboard's switches, ignores unknown ids, saves and reports them", async () => {
    const { switches, storage, info } = setup(() => Promise.resolve(answer(4, ["chatbot", "leveling", "from-the-future"])));
    await switches.check();
    expect(switches.pausedModules()).toEqual(["chatbot", "leveling"]);
    expect(storage.save).toHaveBeenCalledWith({ revision: 4, paused: ["chatbot", "leveling"] });
    expect(info).toHaveBeenCalledWith("Paused from the dashboard: chatbot, leveling.");
    expect(switches.report()).toMatchObject({ appliedRevision: 4, modules: expect.arrayContaining([{ id: "chatbot", configured: true, running: false }]) });
    await switches.check();
    expect(storage.save).toHaveBeenCalledOnce();
  });

  it("resumes everything when the dashboard says so", async () => {
    let next = answer(1, ["chatbot"]);
    const { switches, info } = setup(() => Promise.resolve(next));
    await switches.check();
    next = answer(2, []);
    await switches.check();
    expect(switches.isPaused("chatbot")).toBe(false);
    expect(info).toHaveBeenLastCalledWith("Every module runs again.");
  });

  it("starts from the saved switches and keeps them when the dashboard fails", async () => {
    const { switches, warn } = setup(() => Promise.reject(new Error("HTTP 503")), { revision: 5, paused: ["honeypot"] });
    await switches.initialize();
    expect(switches.isPaused("honeypot")).toBe(true);
    await switches.check();
    await switches.check();
    expect(switches.isPaused("honeypot")).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("stops asking an older dashboard but keeps the saved switches", async () => {
    const { switches, warn } = setup(() => Promise.reject(new ControlUnsupportedError()), { revision: 2, paused: ["leveling"] });
    await switches.initialize();
    await switches.check();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("older than 2.0.40"));
    expect(switches.isPaused("leveling")).toBe(true);
  });

  it("leaves every module running when the saved switches cannot be read", async () => {
    const { switches, storage, warn } = setup(() => Promise.resolve(answer(0, [])));
    storage.load.mockRejectedValueOnce(new Error("db down"));
    await switches.initialize();
    expect(switches.pausedModules()).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });
});
