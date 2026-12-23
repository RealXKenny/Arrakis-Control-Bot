import { describe, expect, it, vi } from "vitest";

import { DashboardDmSettingsClient, DM_KINDS, parseDmSettings, type DmKind, type DmSettings } from "../../../../src/infrastructure/http/dashboard/DashboardDmSettingsClient.js";
import { openNotifyPanel, pressNotifySwitch } from "../../../../src/modules/community/notify/notifyActions.js";
import {
  applyNotifySwitch,
  DM_KIND_DESCRIPTIONS,
  DM_KIND_LABELS,
  NOTIFY_OPEN_ID,
  notifyFailureText,
  notifyPanel,
  notifyPanelBody,
  notifySettingsComponents,
  parseNotifySetId,
} from "../../../../src/modules/community/notify/notifyPanel.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";
import { isKnownComponentInteraction } from "../../../../src/support/interactions/componentCustomIds.js";

const USER = "100000000000000001";
const URL_ = "https://dashboard.example.com/inbox#discord-dms";
const ok = (off: DmKind[]): DmSettings => ({ status: "ok", kinds: [...DM_KINDS], off });
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn(), trace: vi.fn(), write: vi.fn(), has: vi.fn() } as never;

/** Every custom ID and label in a built panel. */
function buttons(payload: ReturnType<typeof notifyPanel>) {
  const json = JSON.stringify(payload.components.map((component) => component.toJSON()));
  return [...json.matchAll(/"custom_id":"([^"]+)"/g)].map((match) => match[1]!);
}

describe("DM settings from the dashboard", () => {
  it("keeps only known kinds in a fixed order and refuses broken answers", () => {
    expect(parseDmSettings({ ok: true, apiVersion: "1", status: "ok", kinds: [...DM_KINDS, "future"], off: ["weekly", "market", "weekly", "future"] }))
      .toEqual({ status: "ok", kinds: [...DM_KINDS], off: ["market", "weekly"] });
    expect(parseDmSettings({ ok: true, apiVersion: "1", status: "limited" })).toEqual({ status: "limited" });
    expect(() => parseDmSettings({ ok: true, apiVersion: "2", status: "ok", kinds: [], off: [] })).toThrow();
    expect(() => parseDmSettings({ ok: true, apiVersion: "1", status: "ok", kinds: [...DM_KINDS] })).toThrow();
    expect(() => parseDmSettings({ ok: true, apiVersion: "1", status: "ok", kinds: [], off: new Array(33).fill("market") })).toThrow();
  });

  it("only talks to an HTTPS dashboard origin, for real member IDs, and sends only known kinds", async () => {
    expect(() => new DashboardDmSettingsClient("http://dashboard.example.com", "token")).toThrow();
    expect(() => new DashboardDmSettingsClient("https://user:pass@dashboard.example.com", "token")).toThrow();
    const fetcher = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: true, apiVersion: "1", status: "ok", kinds: DM_KINDS, off: [] }))));
    const client = new DashboardDmSettingsClient("https://dashboard.example.com", "token", fetcher as unknown as typeof fetch);
    expect(() => client.status("not-a-snowflake")).toThrow();
    await client.set(USER, ["weekly", "bogus" as never, "upkeep"]);
    expect(JSON.parse(String((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ userId: USER, action: "set", off: ["upkeep", "weekly"] });
    expect(client.settingsUrl).toBe(URL_);
  });

  it("answers 429 as limited and other failures as errors", async () => {
    const limited = (() => Promise.resolve(new Response("", { status: 429 }))) as typeof fetch;
    expect(await new DashboardDmSettingsClient("https://dashboard.example.com", "t", limited).status(USER)).toEqual({ status: "limited" });
    const broken = (() => Promise.resolve(new Response("", { status: 500 }))) as typeof fetch;
    await expect(new DashboardDmSettingsClient("https://dashboard.example.com", "t", broken).status(USER)).rejects.toThrow("HTTP 500");
  });
});

describe("/notify panel", () => {
  it("parses only known switch IDs", () => {
    expect(parseNotifySetId("notify:set:market:off")).toEqual({ kind: "market", on: false });
    expect(parseNotifySetId("notify:set:weekly:on")).toEqual({ kind: "weekly", on: true });
    for (const id of ["notify:set:market", "notify:set:market:maybe", "notify:set:spam:on", "notify:set:market:on:x", "notify:open"]) expect(parseNotifySetId(id)).toBeNull();
  });

  it("applies a switch to the latest list without flipping a repeated press back", () => {
    expect(applyNotifySwitch(["weekly"], "market", false)).toEqual(["market", "weekly"]);
    expect(applyNotifySwitch(["market", "weekly"], "market", false)).toEqual(["market", "weekly"]);
    expect(applyNotifySwitch(["market", "weekly"], "market", true)).toEqual(["weekly"]);
    expect(applyNotifySwitch([], "upkeep", true)).toEqual([]);
  });

  it("shows one switch per kind that asks for the opposite state, plus the dashboard link", () => {
    const payload = notifyPanel(ok(["market"]), URL_);
    expect(buttons(payload)).toEqual([...DM_KINDS.map((kind) => `notify:set:${kind}:${kind === "market" ? "on" : "off"}`), "notify:snooze"]);
    const json = JSON.stringify(payload.components[0]!.toJSON());
    expect(json).toContain(URL_);
    expect(json.length).toBeLessThan(4_000);
    expect(notifyPanelBody(DM_KINDS, ["market"])).toContain("🔕 **Market and bounties** · ");
    expect(notifyPanelBody(DM_KINDS, ["market"])).toContain("✅ **Base upkeep** · ");
  });

  it("shows no switches when the settings are unknown", () => {
    for (const status of ["unavailable", "limited", "missing"] as const) {
      const payload = notifyPanel({ status });
      expect(buttons(payload)).toEqual([]);
      expect(JSON.stringify(payload.components[0]!.toJSON())).toContain(notifyFailureText(status).slice(0, 20));
    }
  });

  it("is written in English the translator knows", () => {
    const lines = [
      ...DM_KINDS.flatMap((kind) => [DM_KIND_LABELS[kind], DM_KIND_DESCRIPTIONS[kind]]),
      notifyFailureText("unavailable"), notifyFailureText("limited"), notifyFailureText("missing"),
      "Discord DMs", "Notification settings", "Open on the dashboard",
      ...notifyPanelBody(DM_KINDS, ["weekly"]).split("\n").filter(Boolean),
    ];
    for (const line of lines) expect(translate("de", line), line).not.toBe(line);
  });

  it("puts a Notification settings button under DMs that the router knows", () => {
    const row = notifySettingsComponents()[0]!.toJSON();
    expect(row.components).toEqual([expect.objectContaining({ custom_id: NOTIFY_OPEN_ID, label: "Notification settings" })]);
    for (const customId of [NOTIFY_OPEN_ID, "notify:set:market:off"]) {
      expect(isKnownComponentInteraction({ isButton: () => true, customId } as never)).toBe(true);
    }
  });
});

function interaction(customId: string, source: unknown, guildId: string | null = null) {
  return {
    customId,
    guildId,
    user: { id: USER },
    client: { dashboardDmSettings: source, allowedGuildIds: ["200000000000000002"] },
    reply: vi.fn(() => Promise.resolve()),
    deferReply: vi.fn(() => Promise.resolve()),
    deferUpdate: vi.fn(() => Promise.resolve()),
    editReply: vi.fn(() => Promise.resolve()),
    followUp: vi.fn(() => Promise.resolve()),
  };
}

describe("/notify actions", () => {
  it("opens the member's own panel privately", async () => {
    const source = { settingsUrl: URL_, status: vi.fn(() => Promise.resolve(ok([]))) };
    const press = interaction(NOTIFY_OPEN_ID, source);
    await openNotifyPanel(press as never, logger);
    expect(source.status).toHaveBeenCalledWith(USER);
    expect(press.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(press.editReply).toHaveBeenCalledTimes(1);
  });

  it("refuses servers the bot does not serve and bots without a dashboard", async () => {
    const source = { settingsUrl: URL_, status: vi.fn() };
    const elsewhere = interaction(NOTIFY_OPEN_ID, source, "300000000000000003");
    await openNotifyPanel(elsewhere as never, logger);
    expect(source.status).not.toHaveBeenCalled();
    expect(elsewhere.reply).toHaveBeenCalledTimes(1);
    const missing = interaction("notify:set:market:off", undefined);
    await pressNotifySwitch(missing as never, logger);
    expect(missing.reply).toHaveBeenCalledWith(expect.objectContaining({ content: notifyFailureText("missing") }));
  });

  it("sends the whole new list from fresh settings and redraws from the dashboard's answer", async () => {
    const source = {
      settingsUrl: URL_,
      status: vi.fn(() => Promise.resolve(ok(["weekly"]))),
      set: vi.fn((_user: string, off: string[]) => Promise.resolve(ok(off as DmKind[]))),
    };
    const press = interaction("notify:set:market:off", source);
    await pressNotifySwitch(press as never, logger);
    expect(press.deferUpdate).toHaveBeenCalledTimes(1);
    expect(source.set).toHaveBeenCalledWith(USER, ["market", "weekly"]);
    expect(press.editReply).toHaveBeenCalledTimes(1);
    expect(press.followUp).not.toHaveBeenCalled();
  });

  it("keeps the panel and answers privately when the dashboard refuses or fails", async () => {
    const limited = { settingsUrl: URL_, status: vi.fn(() => Promise.resolve({ status: "limited" })), set: vi.fn() };
    const first = interaction("notify:set:market:off", limited);
    await pressNotifySwitch(first as never, logger);
    expect(limited.set).not.toHaveBeenCalled();
    expect(first.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: notifyFailureText("limited") }));
    const failing = { settingsUrl: URL_, status: vi.fn(() => Promise.reject(new Error("down"))), set: vi.fn() };
    const second = interaction("notify:set:market:off", failing);
    await pressNotifySwitch(second as never, logger);
    expect(second.editReply).not.toHaveBeenCalled();
    expect(second.followUp).toHaveBeenCalledWith(expect.objectContaining({ content: notifyFailureText("unavailable") }));
  });
});

describe("channel notice switch on the panel (#116)", () => {
  it("shows the bot's own switch with the dashboard switches, and alone when the dashboard can't be read", () => {
    const withSwitch = notifyPanel(ok([]), URL_, true);
    expect(buttons(withSwitch)).toContain("dm-fallback:set:off");
    expect(JSON.stringify(withSwitch.components.map((component) => component.toJSON()))).toContain("Channel notices");
    expect(buttons(notifyPanel({ status: "missing" }, undefined, false))).toEqual(["dm-fallback:set:on"]);
    expect(buttons(notifyPanel(ok([]), URL_))).not.toContain("dm-fallback:set:off");
  });
});
