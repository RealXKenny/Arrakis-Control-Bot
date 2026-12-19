import { describe, expect, it } from "vitest";

import { chatInputCommandPath, CommandReplyTimes, REPLY_REPORT_COMMANDS } from "../../../src/modules/system/CommandReplyTimes.js";

function clock(start = 1_800_000_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

describe("CommandReplyTimes (#146)", () => {
  it("reports the last hour overall and per command with median, 95th percentile and the share under a second", () => {
    const time = clock();
    const replies = new CommandReplyTimes(time.now);
    for (let index = 1; index <= 20; index += 1) replies.record("bank balance", index * 100);
    replies.record("help", 50);
    const report = replies.report();
    expect(report).toMatchObject({ windowMinutes: 60, count: 21, underOneSecond: 10 });
    expect(report.commands[0]).toEqual({ name: "bank balance", count: 20, p50Ms: 1_000, p95Ms: 1_900, underOneSecond: 9 });
    expect(report.commands[1]).toEqual({ name: "help", count: 1, p50Ms: 50, p95Ms: 50, underOneSecond: 1 });
  });

  it("forgets samples older than the window", () => {
    const time = clock();
    const replies = new CommandReplyTimes(time.now);
    replies.record("help", 200);
    time.advance(30 * 60_000);
    replies.record("market-watch add", 400);
    time.advance(31 * 60_000);
    expect(replies.report()).toMatchObject({ count: 1, commands: [{ name: "market-watch add", count: 1 }] });
    time.advance(60 * 60_000);
    expect(replies.report()).toEqual({ windowMinutes: 60, count: 0, p50Ms: null, p95Ms: null, underOneSecond: 0, commands: [] });
  });

  it("bounds names, durations and the number of commands reported", () => {
    const replies = new CommandReplyTimes(clock().now);
    replies.record("<@123> injected", 100);
    replies.record("help", -5);
    replies.record("help", Number.NaN);
    replies.record("help", 5_000_000);
    for (let index = 0; index < 40; index += 1) replies.record(`command-${index}`, 10);
    const report = replies.report();
    expect(report.commands).toHaveLength(REPLY_REPORT_COMMANDS);
    expect(report.commands[0]).toMatchObject({ name: "help", count: 2, p50Ms: 0, p95Ms: 900_000 });
    expect(JSON.stringify(report)).not.toContain("123");
    expect(report.count).toBe(43);
  });

  it("names slash commands by their full path", () => {
    const options = (group: string | null, sub: string | null) => ({ getSubcommandGroup: () => group, getSubcommand: () => sub });
    expect(chatInputCommandPath({ commandName: "help", options: options(null, null) })).toBe("help");
    expect(chatInputCommandPath({ commandName: "bank", options: options(null, "balance") })).toBe("bank balance");
    expect(chatInputCommandPath({ commandName: "server", options: options("event", "attendance") })).toBe("server event attendance");
    const throwing = { getSubcommandGroup: () => { throw new Error("no"); }, getSubcommand: () => null };
    expect(chatInputCommandPath({ commandName: "ping", options: throwing })).toBe("ping");
  });
});
