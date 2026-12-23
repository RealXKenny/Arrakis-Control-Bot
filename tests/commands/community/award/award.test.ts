import { describe, expect, it, vi } from "vitest";

import { execute, formatAwards } from "../../../../src/commands/community/award/award.js";
import { execute as mentor } from "../../../../src/commands/community/mentor/mentor.js";
import { parseAwardsAnswer } from "../../../../src/infrastructure/http/dashboard/DashboardAwardsClient.js";

describe("/award", () => {
  it("lists open votes and winners, and refuses bad responses", () => {
    const text = formatAwards([
      { id: "aaaaaaaa", title: "Best builder", open: true, mine: "Chani", results: null },
      { id: "bbbbbbbb", title: "Kindest", open: false, mine: null, results: [{ name: "Stilgar", votes: 3 }] },
    ]);
    expect(text).toContain("your vote: Chani");
    expect(text).toContain("Stilgar (3)");
    expect(() => parseAwardsAnswer({ apiVersion: "2" })).toThrow("Invalid dashboard awards response");
  });

  it("sends the member's vote and shows a refusal", async () => {
    const run = vi.fn().mockResolvedValue({ status: "refused", message: "Voting has already closed for this award." });
    const editReply = vi.fn().mockResolvedValue({});
    await execute({
      client: { dashboardAwards: { run } },
      user: { id: "1", username: "paul" },
      options: { getSubcommand: () => "vote", getString: (name: string) => (name === "id" ? " AAAAAAAA " : "Chani") },
      deferReply: vi.fn().mockResolvedValue({}),
      editReply,
    } as never);
    expect(run).toHaveBeenCalledWith({ userId: "1", username: "paul" }, { action: "vote", id: "aaaaaaaa", name: "Chani" });
    expect(editReply.mock.calls[0]![0]).toMatchObject({ content: "Voting has already closed for this award." });
  });
});

describe("/mentor", () => {
  it("opens a thread and pings only the asker", async () => {
    const send = vi.fn().mockResolvedValue({});
    const create = vi.fn().mockResolvedValue({ id: "9", send });
    await mentor({
      channel: { type: 0, threads: { create } },
      appPermissions: { has: () => true },
      user: { id: "1" },
      options: { getString: () => "How do I survive the storm? @everyone" },
      deferReply: vi.fn().mockResolvedValue({}),
      editReply: vi.fn().mockResolvedValue({}),
    } as never);
    expect(send.mock.calls[0]![0]).toMatchObject({ allowedMentions: { users: ["1"], roles: [] } });
  });
});
