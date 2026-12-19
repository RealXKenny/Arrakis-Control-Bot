import type { Interaction } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadCrashReportConfig } from "../../../src/infrastructure/config/crashReports.js";
import {
  CrashReporter,
  crashPlace,
  EDIT_GAP_MS,
  GROUP_WINDOW_MS,
  MAX_NEW_PER_WINDOW,
  errorSummary,
  fingerprint,
  ownFrames,
  reportText,
  scrub,
  type CrashEvent,
} from "../../../src/modules/system/crash-reports/crashReports.js";

function errorWithStack(message: string, frames: string[]): Error {
  const error = new Error(message);
  error.stack = [`Error: ${message}`, ...frames].join("\n");
  return error;
}

const FRAMES = [
  "    at async handleVote (/home/container/dist/src/modules/polls/pollActions.js:120:11)",
  "    at Object.run (/home/container/node_modules/@sapphire/framework/dist/index.js:5:1)",
  "    at PollButton.run (/home/container/dist/src/interaction-handlers/polls/poll-button.js:33:9)",
];

function harness() {
  const post = vi.fn<(text: string) => Promise<string>>(() => Promise.resolve("900000000000000001"));
  const edit = vi.fn<(messageId: string, text: string) => Promise<void>>(() => Promise.resolve());
  const log = { debug: vi.fn(), warn: vi.fn() };
  return { post, edit, log, reporter: new CrashReporter({ post, edit, log }) };
}

function event(at: number, overrides: Partial<CrashEvent> = {}): CrashEvent {
  return { source: "button", place: "poll:vote:#", error: errorWithStack("Vote 123456789012345678 failed", FRAMES), at, ...overrides };
}

describe("crash report config", () => {
  it("is off while empty and rejects malformed ids", () => {
    expect(loadCrashReportConfig({})).toBeNull();
    expect(loadCrashReportConfig({ CRASH_REPORT_CHANNEL_ID: " " })).toBeNull();
    expect(loadCrashReportConfig({ CRASH_REPORT_CHANNEL_ID: "123456789012345678" })).toEqual({ channelId: "123456789012345678" });
    expect(() => loadCrashReportConfig({ CRASH_REPORT_CHANNEL_ID: "general" })).toThrow("CRASH_REPORT_CHANNEL_ID");
  });
});

describe("crash report text", () => {
  it("removes ids, mentions, e-mail addresses, tokens and URL queries", () => {
    expect(scrub("<@123456789012345678> <@&123456789012345678> <#123456789012345678>")).toBe("<#> <#> <#>");
    expect(scrub("mail kenny.test+x@example.com now")).toBe("mail <email> now");
    expect(scrub("GET https://api.example.com/v1/x?token=abc&user=5 failed")).toBe("GET https://api.example.com/v1/x failed");
    expect(scrub("game-broadcast:send:0123456789abcdef")).toBe("game-broadcast:send:…");
    expect(scrub("ticket:close:123456789012345678")).toBe("ticket:close:#");
    expect(scrub("retry 3 of 5")).toBe("retry 3 of 5");
  });

  it("keeps only the bot's own frames, relative, at most five", () => {
    expect(ownFrames(errorWithStack("x", FRAMES))).toEqual(["handleVote dist/src/modules/polls/pollActions.js:120", "PollButton.run dist/src/interaction-handlers/polls/poll-button.js:33"]);
    const many = Array.from({ length: 8 }, (_, index) => `    at f${index} (C:\\bot\\src\\a${index}.ts:${index + 1}:2)`);
    expect(ownFrames(errorWithStack("x", many))).toHaveLength(5);
    expect(ownFrames(errorWithStack("x", many))[0]).toBe("f0 src/a0.ts:1");
    expect(ownFrames("not an error")).toEqual([]);
  });

  it("summarises odd thrown values and clips long messages", () => {
    expect(errorSummary("plain text")).toBe("plain text");
    expect(errorSummary({ odd: true })).toBe("Non-error value thrown");
    expect(errorSummary(new Error("x".repeat(400)))).toHaveLength(300);
  });

  it("gives the same fingerprint to the same problem with different ids, and a new one for a new place", () => {
    const a = fingerprint(event(0));
    expect(fingerprint(event(0, { error: errorWithStack("Vote 999 failed", FRAMES) }))).toBe(a);
    expect(fingerprint(event(0, { place: "poll:close:#" }))).not.toBe(a);
    expect(fingerprint(event(0, { error: new TypeError("Vote 1 failed") }))).not.toBe(a);
  });

  it("shows the count only for repeats and never pings", () => {
    const group = { key: "abc", source: "command" as const, place: "/server broadcast", summary: "Error: boom", frames: ["run src/a.ts:1"], first: 1_000, last: 61_000, count: 1 };
    expect(reportText(group)).not.toContain("Seen:");
    expect(reportText({ ...group, count: 3 })).toContain("**Seen:** 3 times, last <t:61:R>");
    expect(reportText(group)).toContain("**Where:** /server broadcast (command)");
  });
});

describe("crashPlace", () => {
  const base = { isChatInputCommand: () => false, isAutocomplete: () => false, isContextMenuCommand: () => false, isButton: () => false, isAnySelectMenu: () => false, isModalSubmit: () => false };
  const as = (value: object) => ({ ...base, ...value }) as unknown as Interaction;

  it("names the command path, never option values", () => {
    const options = { getSubcommandGroup: () => null, getSubcommand: () => "broadcast", getString: () => "secret text" };
    expect(crashPlace(as({ isChatInputCommand: () => true, commandName: "server", options }))).toEqual({ source: "command", place: "/server broadcast" });
    expect(crashPlace(as({ isAutocomplete: () => true, commandName: "server", options }))).toEqual({ source: "autocomplete", place: "/server broadcast" });
  });

  it("scrubs ids out of component custom ids", () => {
    expect(crashPlace(as({ isButton: () => true, customId: "ticket:close:123456789012345678" }))).toEqual({ source: "button", place: "ticket:close:#" });
    expect(crashPlace(as({ isAnySelectMenu: () => true, customId: "role-menu:123456789012345678" }))).toEqual({ source: "menu", place: "role-menu:#" });
    expect(crashPlace(as({ isModalSubmit: () => true, customId: "appeal:form:0123456789abcdef" }))).toEqual({ source: "form", place: "appeal:form:…" });
    expect(crashPlace(as({ isContextMenuCommand: () => true, commandName: "Report message" }))).toEqual({ source: "context menu", place: "Apps > Report message" });
  });
});

describe("CrashReporter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("posts once and edits the same report for repeats, at most once a minute", async () => {
    const { reporter, post, edit } = harness();
    vi.setSystemTime(0);
    reporter.report(event(0));
    await vi.advanceTimersByTimeAsync(0);
    for (let index = 1; index <= 4; index += 1) reporter.report(event(index * 1_000));
    expect(post).toHaveBeenCalledTimes(1);
    expect(edit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(EDIT_GAP_MS);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0]?.[0]).toBe("900000000000000001");
    expect(edit.mock.calls[0]?.[1]).toContain("5 times");
    reporter.stop();
  });

  it("waits for a slow first post before editing", async () => {
    const { reporter, post, edit } = harness();
    let finish: (id: string) => void = () => undefined;
    post.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    reporter.report(event(0));
    reporter.report(event(1));
    await vi.advanceTimersByTimeAsync(EDIT_GAP_MS);
    expect(edit).not.toHaveBeenCalled();
    finish("900000000000000002");
    await vi.advanceTimersByTimeAsync(0);
    expect(edit).toHaveBeenCalledWith("900000000000000002", expect.stringContaining("2 times"));
  });

  it("starts a new report once the error has been quiet for an hour", async () => {
    const { reporter, post } = harness();
    reporter.report(event(0));
    reporter.report(event(GROUP_WINDOW_MS + 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(2);
    reporter.stop();
  });

  it("caps new reports in an error storm and warns once", async () => {
    const { reporter, post, log } = harness();
    for (let index = 0; index < MAX_NEW_PER_WINDOW + 3; index += 1) reporter.report(event(index, { place: `place ${String.fromCharCode(97 + index)}` }));
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(MAX_NEW_PER_WINDOW);
    expect(log.warn).toHaveBeenCalledTimes(1);
    reporter.report(event(10 * 60_000 + 10, { place: "place z" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(MAX_NEW_PER_WINDOW + 1);
  });

  it("never throws when Discord refuses the post or the edit", async () => {
    const { reporter, post, edit, log } = harness();
    post.mockRejectedValueOnce(new Error("Missing Access"));
    expect(() => reporter.report(event(0))).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    expect(log.debug).toHaveBeenCalledWith(expect.stringContaining("Unable to post crash report"), expect.any(Error));
    reporter.report(event(GROUP_WINDOW_MS * 2));
    await vi.advanceTimersByTimeAsync(0);
    edit.mockRejectedValueOnce(new Error("Unknown Message"));
    reporter.report(event(GROUP_WINDOW_MS * 2 + 1));
    await vi.advanceTimersByTimeAsync(EDIT_GAP_MS);
    expect(log.debug).toHaveBeenCalledWith(expect.stringContaining("Unable to update crash report"), expect.any(Error));
  });
});
