import { describe, expect, it, vi } from "vitest";

import type { SwitchStorage } from "../../../src/infrastructure/database/control/BotControlRepository.js";
import { ControlUnsupportedError, type BotControlAnswer, type BotControlReport } from "../../../src/infrastructure/http/dashboard/DashboardControlClient.js";
import { BotModuleSwitches } from "../../../src/modules/system/BotModuleSwitches.js";

const answer = (revision: number, paused: string[], extra: Partial<BotControlAnswer> = {}): BotControlAnswer => ({
  revision,
  updatedAt: null,
  paused,
  settings: null,
  actions: [],
  ...extra,
});

function setup(
  exchange: (report: BotControlReport) => Promise<BotControlAnswer>,
  saved: { revision: number; paused: string[] } | null = null,
  jobs: Partial<ConstructorParameters<typeof BotModuleSwitches>[2]> = {},
) {
  const storage = {
    initialize: vi.fn(() => Promise.resolve()),
    load: vi.fn(() => Promise.resolve(saved)),
    save: vi.fn(() => Promise.resolve()),
    loadSettings: vi.fn(() => Promise.resolve(null as { revision: number; values: Record<string, string> } | null)),
    saveSettings: vi.fn<(settings: { revision: number; values: Record<string, string> }) => Promise<void>>(() => Promise.resolve()),
  } satisfies SwitchStorage;
  const warn = vi.fn();
  const info = vi.fn();
  const sent = vi.fn(exchange);
  const switches = new BotModuleSwitches({ exchange: sent }, storage, {
    intervalMs: 15_000,
    version: () => "2.0.31",
    configured: () => ({ chatbot: true, "ticket-assistant": false, leveling: true, suggestions: true, "music-requests": true, honeypot: false }),
    warn,
    info,
    ...jobs,
  });
  return { switches, storage, warn, info, sent };
}

const JOB = "5d0c8c3e-6a9b-4c1f-9a51-2f4f0f7b9e01";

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

  it("saves new channel and role settings for the next start and reports both revisions", async () => {
    const { switches, storage, info } = setup(
      () => Promise.resolve(answer(0, [], { settings: { revision: 3, values: { WELCOME_CHANNEL_ID: "300000000000000001" } } })),
      null,
      { appliedSettingsRevision: () => 2 },
    );
    storage.loadSettings.mockResolvedValueOnce({ revision: 2, values: {} });
    await switches.initialize();
    expect(switches.report().settings).toEqual({ appliedRevision: 2, savedRevision: 2 });
    await switches.check();
    expect(storage.saveSettings).toHaveBeenCalledWith({ revision: 3, values: { WELCOME_CHANNEL_ID: "300000000000000001" } });
    expect(info).toHaveBeenCalledWith(expect.stringContaining("apply when the bot restarts"));
    expect(switches.report().settings).toEqual({ appliedRevision: 2, savedRevision: 3 });
    await switches.check();
    expect(storage.saveSettings).toHaveBeenCalledOnce();
  });

  it("tries a failed settings save again on the next check", async () => {
    const { switches, storage, warn } = setup(() => Promise.resolve(answer(0, [], { settings: { revision: 1, values: {} } })), null, {
      appliedSettingsRevision: () => 0,
    });
    storage.saveSettings.mockRejectedValueOnce(new Error("db down"));
    await switches.check();
    expect(warn).toHaveBeenCalledOnce();
    await switches.check();
    expect(storage.saveSettings).toHaveBeenCalledTimes(2);
    expect(switches.report().settings?.savedRevision).toBe(1);
  });

  it("asks for jobs only on the job shard, runs each once and reports the outcome straight away", async () => {
    const runAction = vi.fn(() => Promise.resolve({ ok: true, message: "Refreshed the music panel." }));
    let next = answer(0, [], { actions: [{ id: JOB, type: "refresh-panel", params: { label: "music panel" } }] });
    const { switches, sent } = setup(
      () => {
        const reply = next;
        next = answer(0, []);
        return Promise.resolve(reply);
      },
      null,
      { takesActions: () => true, runAction },
    );
    expect(switches.report().takesActions).toBe(true);
    await switches.check();
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
    expect(runAction).toHaveBeenCalledOnce();
    expect(sent.mock.calls[1]![0].results).toEqual([{ id: JOB, ok: true, message: "Refreshed the music panel." }]);
    // Once the dashboard has the outcome it is not sent again.
    await switches.check();
    expect(sent.mock.calls[2]![0].results).toBeUndefined();
  });

  it("reports a job that threw as failed and runs a restart only after reporting it", async () => {
    const order: string[] = [];
    const runAction = vi.fn((action: { type: string }) =>
      action.type === "restart"
        ? Promise.resolve({ ok: true, message: "Restarting.", afterReport: () => order.push("restart") })
        : Promise.reject(new Error("Missing Access")),
    );
    let next = answer(0, [], {
      actions: [
        { id: JOB, type: "announce", params: {} },
        { id: "9b2f3a51-4d6e-4f70-9b8c-0d1e2f3a4b5c", type: "restart", params: {} },
      ],
    });
    const { switches, sent } = setup(
      (report) => {
        if (report.results) order.push("report");
        const reply = next;
        next = answer(0, []);
        return Promise.resolve(reply);
      },
      null,
      { takesActions: () => true, runAction },
    );
    await switches.check();
    await vi.waitFor(() => expect(order).toEqual(["report", "restart"]));
    expect(sent.mock.calls[1]![0].results).toEqual([
      { id: JOB, ok: false, message: "Missing Access" },
      { id: "9b2f3a51-4d6e-4f70-9b8c-0d1e2f3a4b5c", ok: true, message: "Restarting." },
    ]);
  });

  it("never asks for jobs without a runner or off the job shard", () => {
    expect(setup(() => Promise.resolve(answer(0, []))).switches.report().takesActions).toBeUndefined();
    expect(setup(() => Promise.resolve(answer(0, [])), null, { takesActions: () => false, runAction: vi.fn() }).switches.report().takesActions).toBeUndefined();
  });
});
