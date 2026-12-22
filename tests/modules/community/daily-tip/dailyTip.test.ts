import { describe, expect, it, vi } from "vitest";

import type { DailyTipStorage } from "../../../../src/infrastructure/database/guides/DailyTipRepository.js";
import { DailyTipService, RETRY_AFTER_MS, type DailyTipDeps } from "../../../../src/modules/community/daily-tip/DailyTipService.js";
import {
  NO_REPEAT_DAYS,
  TIP_TOPICS,
  chooseTip,
  extractTips,
  formatTip,
  loadDailyTipConfig,
  localDay,
  type DailyTip,
} from "../../../../src/modules/community/daily-tip/dailyTips.js";
import { loadGuides, type Guide } from "../../../../src/modules/community/guides/guideLibrary.js";

const GUILD = "444444444444444444";
const CHANNEL = "555555555555555555";
const DAY = 86_400_000;

function guide(topic: Guide["topic"], body: string): Guide {
  return { topic, slug: "survival", title: "15 survival tips", tags: [], sources: [], body };
}

const tip = (id: string): DailyTip => ({ id, topic: "game-tips", slug: "survival", guideTitle: "15 survival tips", text: `**Tip ${id}.** Do the thing.` });

describe("extractTips", () => {
  it("keeps full-sentence list items with a bold lead, from the tip topics only", () => {
    const body = [
      "## Staying alive",
      "1. **Worms and sandstorms delete your backpack.** Die to anything else and your loot waits where you fell.",
      "- **Drumsand** (dark red sand) is very loud. Step on it and a worm is almost certainly coming.",
      "- **Chusuk** — Cultured, Chusuk Music",
      "2. **Stay off open sand.** Worms come for vibration and noise from your shield and your suspensor belt",
      "Plain paragraph that is long enough to be a tip but is not a list item at all, so it is skipped.",
      "1. **Worms and sandstorms delete your backpack.** Die to anything else and your loot waits where you fell.",
    ].join("\n");
    const tips = extractTips([guide("game-tips", body), guide("builds", body)]);
    expect(tips.map((entry) => entry.text)).toEqual([
      "**Worms and sandstorms delete your backpack.** Die to anything else and your loot waits where you fell.",
      "**Drumsand** (dark red sand) is very loud. Step on it and a worm is almost certainly coming.",
    ]);
    expect(tips[0]?.id).toMatch(/^game-tips\/survival#[0-9a-f]{12}$/);
  });

  it("finds enough tips in the bot's own guides to go 60 days without repeating", async () => {
    const guides = (await Promise.all(TIP_TOPICS.map((topic) => loadGuides(topic)))).flat();
    const tips = extractTips(guides);
    expect(tips.length).toBeGreaterThanOrEqual(NO_REPEAT_DAYS);
    expect(new Set(tips.map((entry) => entry.id)).size).toBe(tips.length);
  });
});

describe("chooseTip", () => {
  const now = new Date("2027-04-10T12:00:00Z");
  it("skips tips posted in the last 60 days", () => {
    const recent = new Map([["a", new Date(now.getTime() - 59 * DAY)], ["b", new Date(now.getTime() - 61 * DAY)]]);
    expect(chooseTip([tip("a"), tip("b")], recent, now, () => 0)?.id).toBe("b");
    expect(chooseTip([tip("a"), tip("b"), tip("c")], recent, now, () => 0.99)?.id).toBe("c");
  });

  it("falls back to the tip posted longest ago when every tip is recent, and to null with no tips", () => {
    const recent = new Map([["a", new Date(now.getTime() - 2 * DAY)], ["b", new Date(now.getTime() - 5 * DAY)]]);
    expect(chooseTip([tip("a"), tip("b")], recent, now)?.id).toBe("b");
    expect(chooseTip([], recent, now)).toBeNull();
  });
});

describe("settings, time and text", () => {
  it("reads the channel, time and time zone and rejects bad values", () => {
    expect(loadDailyTipConfig({})).toBeUndefined();
    expect(loadDailyTipConfig({ DAILY_TIP_CHANNEL_ID: CHANNEL })).toEqual({ channelId: CHANNEL, minute: 720, timeZone: "America/New_York" });
    expect(loadDailyTipConfig({ DAILY_TIP_CHANNEL_ID: CHANNEL, DAILY_TIP_TIME: "18:30", DAILY_TIP_TIME_ZONE: "Europe/Berlin" }))
      .toEqual({ channelId: CHANNEL, minute: 1110, timeZone: "Europe/Berlin" });
    expect(() => loadDailyTipConfig({ DAILY_TIP_CHANNEL_ID: "tips" })).toThrow(/channel ID/);
    expect(() => loadDailyTipConfig({ DAILY_TIP_CHANNEL_ID: CHANNEL, DAILY_TIP_TIME: "25:00" })).toThrow(/24-hour/);
    expect(() => loadDailyTipConfig({ DAILY_TIP_CHANNEL_ID: CHANNEL, DAILY_TIP_TIME_ZONE: "Mars/Olympus" })).toThrow(/time zone/);
  });

  it("works out the local day and minute in the configured zone", () => {
    expect(localDay(new Date("2027-04-10T23:30:00Z"), "Europe/Berlin")).toEqual({ day: "2027-04-11", minute: 90 });
    expect(localDay(new Date("2027-04-10T23:30:00Z"), "UTC")).toEqual({ day: "2027-04-10", minute: 1410 });
  });

  it("formats the post with a translated heading and a link to the full guide when there is one", () => {
    expect(formatTip(tip("a"), "https://discord.com/channels/1/2", "en")).toBe("💡 **Tip of the day**\n**Tip a.** Do the thing.\n-# Full guide: [15 survival tips](<https://discord.com/channels/1/2>)");
    expect(formatTip(tip("a"), null, "de")).toContain("Tipp des Tages");
    expect(formatTip(tip("a"), null, "en")).toContain("-# From the guide: 15 survival tips");
  });
});

/** In-memory storage with the same day-claim rule as the table's primary key. */
function memoryStorage(): DailyTipStorage & { rows: { guildId: string; day: string; tipId: string; postedAt: Date }[] } {
  const rows: { guildId: string; day: string; tipId: string; postedAt: Date }[] = [];
  return {
    rows,
    initialize: () => Promise.resolve(),
    claim: (guildId, day, tipId, postedAt) => {
      if (rows.some((row) => row.guildId === guildId && row.day === day)) return Promise.resolve(false);
      rows.push({ guildId, day, tipId, postedAt });
      return Promise.resolve(true);
    },
    release: (guildId, day) => {
      const index = rows.findIndex((row) => row.guildId === guildId && row.day === day);
      if (index >= 0) rows.splice(index, 1);
      return Promise.resolve();
    },
    recent: (guildId, since) => {
      const map = new Map<string, Date>();
      for (const row of rows) if (row.guildId === guildId && row.postedAt >= since && (map.get(row.tipId)?.getTime() ?? 0) < row.postedAt.getTime()) map.set(row.tipId, row.postedAt);
      return Promise.resolve(map);
    },
    prune: () => Promise.resolve(),
  };
}

function setup(tips: DailyTip[], overrides: Partial<DailyTipDeps> = {}) {
  let time = Date.parse("2027-04-10T11:59:00Z");
  const storage = memoryStorage();
  const deps = {
    tips: vi.fn(() => Promise.resolve(tips)),
    guildOf: vi.fn<DailyTipDeps["guildOf"]>(() => Promise.resolve(GUILD)),
    guideUrl: vi.fn(() => Promise.resolve<string | null>(null)),
    language: () => "en" as const,
    post: vi.fn<DailyTipDeps["post"]>(() => Promise.resolve()),
  };
  Object.assign(deps, overrides);
  const log = { info: vi.fn(), warn: vi.fn() };
  let seed = 0;
  const service = new DailyTipService({ channelId: CHANNEL, minute: 720, timeZone: "UTC" }, storage, deps, log, () => time, () => ((seed = (seed * 9301 + 49297) % 233280) / 233280));
  return { service, storage, deps, log, set: (iso: string) => { time = Date.parse(iso); }, advance: (ms: number) => { time += ms; } };
}

describe("DailyTipService", () => {
  it("posts once a day after the configured time, and a second process or restart that day does not post again", async () => {
    const { service, deps, set } = setup([tip("a"), tip("b")]);
    expect(await service.tick()).toBeNull();
    set("2027-04-10T12:00:00Z");
    expect(await service.tick()).not.toBeNull();
    expect(await service.tick()).toBeNull();
    expect(deps.post).toHaveBeenCalledTimes(1);
    expect(deps.post.mock.calls[0]?.[0]).toBe(CHANNEL);

    const second = setup([tip("a"), tip("b")]);
    second.storage.rows.push({ guildId: GUILD, day: "2027-04-10", tipId: "a", postedAt: new Date("2027-04-10T12:00:00Z") });
    second.set("2027-04-10T15:00:00Z");
    expect(await second.service.tick()).toBeNull();
    expect(second.deps.post).not.toHaveBeenCalled();
  });

  it("never repeats a tip within 60 days", async () => {
    const tips = Array.from({ length: 61 }, (_, index) => tip(`t${index}`));
    const { service, set } = setup(tips);
    const posted: string[] = [];
    for (let day = 0; day < 120; day += 1) {
      set(new Date(Date.parse("2027-04-10T12:05:00Z") + day * DAY).toISOString());
      const id = await service.tick();
      expect(id).not.toBeNull();
      posted.push(id!);
    }
    for (let day = 0; day < posted.length; day += 1) {
      const window = posted.slice(Math.max(0, day - NO_REPEAT_DAYS + 1), day);
      expect(window).not.toContain(posted[day]);
    }
  });

  it("gives the day back after a failed post and tries again after 15 minutes", async () => {
    const post = vi.fn<DailyTipDeps["post"]>(() => Promise.reject(new Error("Missing Access")));
    const { service, storage, log, set, advance } = setup([tip("a")], { post });
    set("2027-04-10T12:00:00Z");
    expect(await service.tick()).toBeNull();
    expect(storage.rows).toHaveLength(0);
    expect(log.warn).toHaveBeenCalled();
    advance(RETRY_AFTER_MS - 60_000);
    expect(await service.tick()).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
    post.mockImplementation(() => Promise.resolve());
    advance(60_000);
    expect(await service.tick()).toBe("a");
  });

  it("warns once when the channel is not usable and posts nothing", async () => {
    const { service, deps, log, set } = setup([tip("a")], { guildOf: () => Promise.resolve(null) });
    set("2027-04-10T12:00:00Z");
    await service.tick();
    await service.tick();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(deps.post).not.toHaveBeenCalled();
  });

  it("links the guide post when the guide forum has it", async () => {
    const { service, deps, set } = setup([tip("a")], { guideUrl: () => Promise.resolve(`https://discord.com/channels/${GUILD}/666666666666666666`) });
    set("2027-04-10T12:00:00Z");
    await service.tick();
    expect(deps.post.mock.calls[0]?.[1]).toContain(`(<https://discord.com/channels/${GUILD}/666666666666666666>)`);
  });
});
