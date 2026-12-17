import type { MessageCreateOptions } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import type { StormReminderStorage } from "../../../../src/infrastructure/database/storms/StormReminderRepository.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";
import { buildStormPanel } from "../../../../src/modules/world/storms/stormAnnouncement.js";
import {
  STORM_REMINDER_BUTTON_ID,
  STORM_REMINDER_CHOICES,
  buildStormReminderDm,
  createStormReminderTick,
  dueReminderLeads,
  formatLead,
  parseReminderLeads,
  stormReminderPicker,
} from "../../../../src/modules/world/storms/stormReminders.js";
import { timelineFromWipe } from "../../../../src/modules/world/storms/stormTimeline.js";

const MINUTE = 60_000;
const start = Date.parse("2026-09-15T00:00:00Z");
const end = start + 10 * 60 * MINUTE;

/** In-memory storage with the same claim semantics as the PostgreSQL table (one row per member, storm and lead). */
function memoryStorage(reminders: Record<string, number[]>): StormReminderStorage & { claims: Set<string> } {
  const claims = new Set<string>();
  return {
    claims,
    initialize: vi.fn(() => Promise.resolve()),
    get: vi.fn((guild: string, user: string) => Promise.resolve(guild ? reminders[user] ?? [] : [])),
    set: vi.fn((guild: string, user: string, leads: readonly number[]) => {
      if (guild) reminders[user] = [...leads];
      return Promise.resolve();
    }),
    list: vi.fn(() => Promise.resolve(Object.entries(reminders).map(([userId, leads]) => ({ userId, leads })))),
    claim: vi.fn((guild: string, user: string, stormStart: number, leads: readonly number[]) => {
      const fresh = leads.filter((lead) => !claims.has(`${user}:${stormStart}:${lead}`));
      for (const lead of fresh) claims.add(`${user}:${stormStart}:${lead}`);
      return Promise.resolve(guild ? fresh.sort((a, b) => b - a) : []);
    }),
    pruneClaims: vi.fn(() => Promise.resolve()),
  };
}

function tick(reminders: Record<string, number[]>, options: { muted?: string[]; failDm?: boolean; window?: { start: number; end: number } | null } = {}) {
  const storage = memoryStorage(reminders);
  const sent: Array<{ userId: string; payload: MessageCreateOptions }> = [];
  const log = { debug: vi.fn(), warn: vi.fn() };
  const run = createStormReminderTick({
    storage,
    guildId: "guild",
    loadWindow: () => Promise.resolve(options.window === undefined ? { start, end } : options.window),
    sendDm: (userId, payload) => {
      if (options.failDm) return Promise.reject(new Error("Cannot send messages to this user"));
      sent.push({ userId, payload });
      return Promise.resolve();
    },
    dmOff: (userId) => Promise.resolve(options.muted?.includes(userId) ?? false),
    log,
  });
  return { run, sent, storage, log };
}

describe("personal storm reminder choices (#58)", () => {
  it("accepts one or two listed times, largest first", () => {
    expect(parseReminderLeads(["60"])).toEqual([60]);
    expect(parseReminderLeads(["10", "1440"])).toEqual([1440, 10]);
    expect(parseReminderLeads([])).toEqual([]);
  });

  it("refuses more than two, unknown or repeated times instead of saving part of them", () => {
    expect(parseReminderLeads(["10", "30", "60"])).toBeNull();
    expect(parseReminderLeads(["15"])).toBeNull();
    expect(parseReminderLeads(["abc"])).toBeNull();
    expect(parseReminderLeads(["60", "60"])).toBeNull();
  });

  it("names the times in minutes and hours", () => {
    expect(STORM_REMINDER_CHOICES.map(formatLead)).toEqual(["10 minutes", "30 minutes", "1 hour", "2 hours", "3 hours", "6 hours", "12 hours", "24 hours"]);
  });

  it("is due from the chosen time until the storm arrives", () => {
    expect(dueReminderLeads([60, 10], start, start - 61 * MINUTE)).toEqual([]);
    expect(dueReminderLeads([60, 10], start, start - 60 * MINUTE)).toEqual([60]);
    expect(dueReminderLeads([10, 60], start, start - 5 * MINUTE)).toEqual([60, 10]);
    expect(dueReminderLeads([60, 10], start, start)).toEqual([]);
  });
});

describe("storm reminder messages (#58)", () => {
  it("gives the arrival and wipe as Discord timestamps and says how to change it", () => {
    const { content, allowedMentions } = buildStormReminderDm({ start, wipe: end, lead: 60 });
    expect(content).toContain(`<t:${start / 1000}:R>`);
    expect(content).toContain(`<t:${end / 1000}:R>`);
    expect(content).toContain("1 hour before the storm");
    expect(content).toContain("**DM reminders**");
    expect(allowedMentions).toEqual({ parse: [] });
  });

  it("is written in the member's language", () => {
    const { content } = buildStormReminderDm({ start, wipe: end, lead: 30 });
    for (const language of ["de", "fr", "ja", "pt-BR"] as const) {
      const translated = translate(language, String(content));
      const lines = translated.split("\n");
      expect(lines).toHaveLength(String(content).split("\n").length);
      // Every line, the heading and footer included, is translated; only the timestamps stay as they are.
      String(content).split("\n").forEach((line, index) => expect(lines[index], `${language}: ${line}`).not.toBe(line));
      expect(translated).toContain(`<t:${start / 1000}:R>`);
    }
  });

  it("translates the picker, its menu and its button", () => {
    const picker = stormReminderPicker([60], false);
    expect(translate("de", picker.content)).not.toBe(picker.content);
    const menu = picker.components[0].toJSON().components[0] as { placeholder: string; options: Array<{ label: string; default?: boolean }> };
    for (const text of [menu.placeholder, ...menu.options.map((option) => option.label)]) expect(translate("de", text), text).not.toBe(text);
    const off = picker.components[1].toJSON().components[0] as { label: string };
    expect(translate("de", off.label)).not.toBe(off.label);
  });

  it("selects the member's current times and disables Turn off when there are none", () => {
    const set = stormReminderPicker([1440, 10], true);
    const menu = set.components[0].toJSON().components[0] as { max_values: number; options: Array<{ value: string; default?: boolean }> };
    expect(menu.max_values).toBe(2);
    expect(menu.options.filter((option) => option.default).map((option) => option.value)).toEqual(["10", "1440"]);
    expect(set.content).toContain("- 24 hours before the storm");
    expect(set.content).toContain("storm alert role ping");
    expect((set.components[1].toJSON().components[0] as { disabled?: boolean }).disabled).toBe(false);

    const none = stormReminderPicker([], false);
    expect(none.content).toContain("You have no storm reminders.");
    expect(none.content).not.toContain("storm alert role ping");
    expect((none.components[1].toJSON().components[0] as { disabled?: boolean }).disabled).toBe(true);
  });

  it("shows the DM reminders button on the storm panel only when reminders are available", () => {
    const timeline = timelineFromWipe(end, "console", start - 1);
    const ids = (reminders: boolean) => JSON.stringify(buildStormPanel(timeline, start - 1, null, reminders).components).match(/"custom_id":"[^"]+"/g) ?? [];
    expect(ids(true)).toContain(`"custom_id":"${STORM_REMINDER_BUTTON_ID}"`);
    expect(ids(false)).not.toContain(`"custom_id":"${STORM_REMINDER_BUTTON_ID}"`);
  });
});

describe("storm reminder check (#58)", () => {
  it("sends one DM at the chosen time and never repeats it", async () => {
    const { run, sent } = tick({ a: [60] });
    await run(start - 61 * MINUTE);
    expect(sent).toHaveLength(0);
    await run(start - 60 * MINUTE);
    await run(start - 59 * MINUTE);
    await run(start - 30 * MINUTE);
    expect(sent.map((dm) => dm.userId)).toEqual(["a"]);
    expect(sent[0]!.payload.content).toContain("1 hour before the storm");
  });

  it("sends each of two times once", async () => {
    const { run, sent } = tick({ a: [60, 10] });
    for (const minutes of [60, 45, 10, 5]) await run(start - minutes * MINUTE);
    expect(sent.map((dm) => String(dm.payload.content).match(/(\d+ \w+) before the storm/)![1])).toEqual(["1 hour", "10 minutes"]);
  });

  it("sends only the closest time when the bot was down through the earlier one", async () => {
    const { run, sent, storage } = tick({ a: [60, 10] });
    await run(start - 8 * MINUTE);
    await run(start - 7 * MINUTE);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload.content).toContain("10 minutes before the storm");
    expect(storage.claims).toEqual(new Set([`a:${start}:60`, `a:${start}:10`]));
  });

  it("skips members who muted storm DMs, without sending later", async () => {
    const { run, sent, storage } = tick({ a: [30], b: [30] }, { muted: ["a"] });
    await run(start - 30 * MINUTE);
    await run(start - 29 * MINUTE);
    expect(sent.map((dm) => dm.userId)).toEqual(["b"]);
    expect(storage.claims.has(`a:${start}:30`)).toBe(true);
  });

  it("does nothing once the storm has arrived or without a schedule", async () => {
    const arrived = tick({ a: [60] });
    await arrived.run(start);
    expect(arrived.sent).toHaveLength(0);
    expect(arrived.storage.list).not.toHaveBeenCalled();

    const unknown = tick({ a: [60] }, { window: null });
    await unknown.run(start - 30 * MINUTE);
    expect(unknown.sent).toHaveLength(0);
  });

  it("keeps going when a member's DMs are closed and does not retry them", async () => {
    const { run, log, storage } = tick({ a: [60], b: [60] }, { failDm: true });
    await expect(run(start - 60 * MINUTE)).resolves.toBeUndefined();
    expect(log.debug).toHaveBeenCalledTimes(2);
    await run(start - 59 * MINUTE);
    expect(log.debug).toHaveBeenCalledTimes(2);
    expect(storage.claims.size).toBe(2);
  });

  it("prunes old claims at most once an hour", async () => {
    const { run, storage } = tick({});
    await run(start - 120 * MINUTE);
    await run(start - 90 * MINUTE);
    await run(start - 59 * MINUTE);
    expect(storage.pruneClaims).toHaveBeenCalledTimes(2);
    expect(storage.pruneClaims).toHaveBeenNthCalledWith(1, start - 120 * MINUTE - 14 * 24 * 60 * MINUTE);
  });
});
