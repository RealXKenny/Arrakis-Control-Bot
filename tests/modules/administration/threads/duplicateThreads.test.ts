import { ChannelType } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { findDuplicateThreads, formatDuplicateReport, formatRemoval, planDuplicates, removeDuplicateThreads } from "../../../../src/modules/administration/threads/duplicateThreads.js";

const BOT = "900000000000000001";

describe("duplicate thread plan", () => {
  it("keeps the oldest thread of each same-named group in a channel", () => {
    const plan = planDuplicates([
      { id: "300", parentId: "a", name: "Patch 1.2" },
      { id: "100", parentId: "a", name: "patch  1.2 " },
      { id: "200", parentId: "a", name: "Patch 1.2" },
      { id: "150", parentId: "b", name: "Patch 1.2" },
      { id: "400", parentId: "a", name: "Patch 1.3" },
    ], new Set());
    expect(plan.duplicates).toEqual([{ id: "200", keptId: "100" }, { id: "300", keptId: "100" }]);
  });

  it("keeps every thread a feature saved, even a newer one", () => {
    const plan = planDuplicates([
      { id: "100", parentId: "a", name: "Guide" },
      { id: "200", parentId: "a", name: "Guide" },
      { id: "300", parentId: "a", name: "Guide" },
    ], new Set(["200", "300"]));
    expect(plan.duplicates).toEqual([{ id: "100", keptId: "200" }]);
  });
});

function thread(id: string, name: string, options: { memberWrote?: boolean; reacted?: boolean } = {}) {
  const messages = new Map([[id, { id, system: false, webhookId: null, author: { id: BOT }, reactions: { cache: new Map(options.reacted ? [["👍", {}]] : []) } }]]);
  if (options.memberWrote) messages.set("m", { id: "m", system: false, webhookId: null, author: { id: "member" }, reactions: { cache: new Map() } });
  return {
    id, name, parentId: "forum", ownerId: BOT, type: ChannelType.PublicThread,
    parent: { isThreadOnly: () => true },
    messages: { fetch: vi.fn().mockResolvedValue(messages) },
    fetchStarterMessage: vi.fn().mockResolvedValue(messages.get(id)),
    delete: vi.fn().mockResolvedValue(undefined),
  };
}

function guild(threads: ReturnType<typeof thread>[]) {
  return {
    members: { me: { id: BOT } },
    channels: {
      fetchActiveThreads: vi.fn().mockResolvedValue({ threads: new Map(threads.map((entry) => [entry.id, entry])) }),
      fetch: vi.fn().mockResolvedValue(new Map()),
    },
  };
}

describe("duplicate thread cleanup", () => {
  it("lists only copies nobody else used as removable and deletes nothing while looking", async () => {
    const original = thread("100000000000000001", "Patch 1.2");
    const copy = thread("100000000000000002", "Patch 1.2");
    const used = thread("100000000000000003", "Patch 1.2", { memberWrote: true });
    const reacted = thread("100000000000000004", "Patch 1.2", { reacted: true });
    const report = await findDuplicateThreads(guild([original, copy, used, reacted]) as never, BOT, { recordedThreadIds: () => Promise.resolve(new Set<string>()) });
    expect(report.scanned).toBe(4);
    expect(report.removable.map((entry) => entry.thread.id)).toEqual([copy.id]);
    expect(report.inUse.map((entry) => entry.thread.id)).toEqual([used.id, reacted.id]);
    for (const entry of [original, copy, used, reacted]) expect(entry.delete).not.toHaveBeenCalled();
    const text = formatDuplicateReport(report);
    expect(text).toContain("1 can be removed");
    expect(text).toContain("2 kept");
    expect(text).toContain(`keeps <#${original.id}>`);
  });

  it("deletes the removable copies only, and skips one a member wrote in since the preview", async () => {
    const original = thread("100000000000000001", "Guide");
    const copy = thread("100000000000000002", "Guide");
    const late = thread("100000000000000003", "Guide");
    const report = await findDuplicateThreads(guild([original, copy, late]) as never, BOT);
    late.messages.fetch.mockResolvedValue(new Map([["m", { id: "m", system: false, webhookId: null, author: { id: "member" }, reactions: { cache: new Map() } }]]));
    const result = await removeDuplicateThreads(report, BOT);
    expect(copy.delete).toHaveBeenCalledOnce();
    expect(late.delete).not.toHaveBeenCalled();
    expect(original.delete).not.toHaveBeenCalled();
    expect(formatRemoval(result)).toBe("Removed 1 duplicate thread.");
  });

  it("reports failures without stopping", async () => {
    const copy = thread("100000000000000002", "Guide");
    copy.delete.mockRejectedValue(Object.assign(new Error("Missing Permissions"), { code: 50013 }));
    const report = await findDuplicateThreads(guild([thread("100000000000000001", "Guide"), copy]) as never, BOT);
    expect(formatRemoval(await removeDuplicateThreads(report, BOT))).toContain("Missing Permissions");
  });

  it("says when there is nothing to remove", async () => {
    const report = await findDuplicateThreads(guild([thread("100000000000000001", "Guide")]) as never, BOT);
    expect(formatDuplicateReport(report)).toContain("No duplicates found");
  });
});
