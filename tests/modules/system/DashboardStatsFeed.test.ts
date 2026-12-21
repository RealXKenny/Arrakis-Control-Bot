import { describe, expect, it, vi } from "vitest";

import { BotStatsRepository, perDay, type BotStatsSections } from "../../../src/infrastructure/database/stats/BotStatsRepository.js";
import { DashboardStatsClient, StatsUnsupportedError } from "../../../src/infrastructure/http/dashboard/DashboardStatsClient.js";
import { DashboardStatsFeed } from "../../../src/modules/system/DashboardStatsFeed.js";

const sections: BotStatsSections = {
  tickets: null,
  suggestions: { posts: 4, new7d: 1, inProgress: 1, implemented: 2 },
  giveaways: null,
  honeypot: { caught24h: 0, caught7d: 1, caught30d: 3 },
  applications: null,
  reminders: { pending: 2 },
  levels: null,
  messages: null,
  voiceRooms: null,
  commandUsage: null,
};

function feed(send: (body: unknown) => Promise<void>) {
  const warn = vi.fn();
  const info = vi.fn();
  const stats = new DashboardStatsFeed({ send }, {
    intervalMs: 300_000,
    firstDelayMs: 90_000,
    version: () => "2.0.24",
    members: () => Promise.resolve({ total: 812, online: 120 }),
    sections: () => Promise.resolve(sections),
    warn,
    info,
  });
  return { stats, warn, info };
}

describe("DashboardStatsFeed", () => {
  it("sends counts only", async () => {
    const send = vi.fn(() => Promise.resolve());
    const { stats } = feed(send);
    const sent = await stats.send();
    expect(send).toHaveBeenCalledWith(sent);
    expect(sent).toMatchObject({ version: "2.0.24", members: { total: 812, online: 120 }, ...sections });
    expect(Object.keys(sent ?? {}).sort()).toEqual(["applications", "collectedAt", "commandUsage", "giveaways", "honeypot", "levels", "members", "messages", "reminders", "suggestions", "tickets", "version", "voiceRooms"]);
  });

  it("warns once while failing and stops on an older dashboard", async () => {
    const send = vi.fn<(body: unknown) => Promise<void>>(() => Promise.reject(new Error("HTTP 503")));
    const { stats, warn, info } = feed(send);
    await stats.send();
    await stats.send();
    expect(warn).toHaveBeenCalledTimes(1);
    send.mockResolvedValueOnce(undefined);
    await stats.send();
    expect(info).toHaveBeenCalledTimes(1);
    send.mockRejectedValueOnce(new StatsUnsupportedError());
    await stats.send();
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("older than 2.0.24"));
  });

  it("only talks to an HTTPS dashboard origin", () => {
    expect(() => new DashboardStatsClient("http://dash.example", "token")).toThrow();
    expect(() => new DashboardStatsClient("https://dash.example/path", "token")).toThrow();
    expect(() => new DashboardStatsClient("https://dash.example", "token")).not.toThrow();
  });
});

describe("BotStatsRepository", () => {
  it("folds day rows into 14 counts, oldest first", () => {
    const days = perDay([{ age: 0, count: "5" }, { age: 13, count: 2 }, { age: 14, count: 9 }, { age: "x", count: 1 }]);
    expect(days).toHaveLength(14);
    expect(days[13]).toBe(5);
    expect(days[0]).toBe(2);
    expect(days.reduce((sum, value) => sum + value, 0)).toBe(7);
  });

  it("reads only enabled sections and turns a failed read into null", async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes("bot_reminders")) return Promise.resolve({ rows: [{ pending: "3" }] });
      if (sql.includes("bot_honeypot_incidents")) return Promise.reject(new Error("relation does not exist"));
      return Promise.resolve({ rows: [] });
    });
    const onError = vi.fn();
    const result = await new BotStatsRepository({ query } as never).read(new Set(["reminders", "honeypot"]), onError);
    expect(result.reminders).toEqual({ pending: 3 });
    expect(result.honeypot).toBeNull();
    expect(result.tickets).toBeNull();
    expect(onError).toHaveBeenCalledWith("honeypot", expect.any(Error));
    expect(query).toHaveBeenCalledTimes(2);
  });
});
