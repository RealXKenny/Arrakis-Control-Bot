import type { Client } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const find = vi.hoisted(() => vi.fn());
vi.mock("../../../../src/modules/administration/threads/duplicateThreads.js", async (original) => ({
  ...(await original<typeof import("../../../../src/modules/administration/threads/duplicateThreads.js")>()),
  findDuplicateThreads: find,
}));

import { REVIEW_BUTTON_ID, buildDuplicateNotice, runDuplicateThreadCheck, scheduleDuplicateThreadCheck } from "../../../../src/modules/administration/threads/duplicateThreadCheck.js";
import type { DuplicateThreadReport } from "../../../../src/modules/administration/threads/duplicateThreads.js";

const thread = (id: string, name: string) => ({ id, name, parentId: "300" }) as never;
const report = (over: Partial<DuplicateThreadReport> = {}): DuplicateThreadReport => ({ scanned: 12, removable: [], inUse: [], unreadable: 0, ...over });

function fakeClient(channelId: string | null = "500") {
  const send = vi.fn().mockResolvedValue({});
  const guild = { id: "9" };
  const channel = { guild, isDMBased: () => false, isSendable: () => true, send };
  const client = { user: { id: "1" }, discordBotControlChannelId: channelId ?? undefined, threadRecords: undefined, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
  return { client, send, guild };
}

afterEach(() => {
  vi.useRealTimers();
  find.mockReset();
});

describe("duplicate thread check after start", () => {
  it("posts nothing when the scan finds no duplicates", async () => {
    const { client, send } = fakeClient();
    find.mockResolvedValue(report());
    expect(buildDuplicateNotice(report())).toBeNull();
    expect(await runDuplicateThreadCheck(client)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("posts one summary with a review button and deletes nothing itself", async () => {
    const { client, send, guild } = fakeClient();
    const found = report({ removable: [{ thread: thread("11", "Rules"), keptId: "10" }], inUse: [{ thread: thread("21", "FAQ"), keptId: "20" }] });
    find.mockResolvedValue(found);
    expect(await runDuplicateThreadCheck(client)).toBe(true);
    expect(find).toHaveBeenCalledWith(guild, "1", undefined);
    expect(send).toHaveBeenCalledOnce();
    const [payload] = send.mock.calls[0] as [{ content: string; components: Array<{ toJSON(): unknown }>; allowedMentions: unknown }];
    expect(payload.content).toContain("2 copies need a look");
    expect(payload.content).toContain("**1 can be removed**");
    expect(payload.content).toContain("**1 kept**");
    expect(payload.allowedMentions).toEqual({ parse: [] });
    const buttons = JSON.stringify(payload.components.map((row) => row.toJSON()));
    expect(buttons).toContain(REVIEW_BUTTON_ID);
    expect(buttons).not.toContain("confirm");
  });

  it("runs once, a while after the start, and only with a control channel", async () => {
    vi.useFakeTimers();
    find.mockResolvedValue(report());
    expect(scheduleDuplicateThreadCheck(fakeClient(null).client)).toBeUndefined();
    const { client } = fakeClient();
    expect(scheduleDuplicateThreadCheck(client, 1_000)).toBeDefined();
    await vi.advanceTimersByTimeAsync(999);
    expect(find).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(find).toHaveBeenCalledOnce();
  });
});
