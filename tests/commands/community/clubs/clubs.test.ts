import { describe, expect, it, vi } from "vitest";

import { execute as loan } from "../../../../src/commands/community/loan/loan.js";
import { parseClubAnswer } from "../../../../src/infrastructure/http/dashboard/DashboardClubsClient.js";
import { formatClub } from "../../../../src/modules/community/clubs/runClubCommand.js";

describe("shared list commands", () => {
  it("escapes member text and keeps clip links", () => {
    expect(formatClub("Builds", ["a *bold* name"])).toContain("a \\*bold\\* name");
    expect(formatClub("Top clips", ["`1` x_y <https://youtu.be/a_b>"])).toContain("<https://youtu.be/a_b>");
    expect(formatClub("Builds", [])).toContain("Nothing here yet.");
    expect(() => parseClubAnswer({ apiVersion: "1", status: "ok" })).toThrow("Invalid dashboard list response");
  });

  it("sends a loan offer for the chosen member", async () => {
    const run = vi.fn().mockResolvedValue({ status: "ok", title: "Your loans", lines: [] });
    await loan({
      client: { dashboardClubs: { run } },
      user: { id: "1", username: "paul" },
      member: null,
      guild: null,
      inCachedGuild: () => true,
      options: {
        getSubcommand: () => "offer",
        getUser: () => ({ id: "2", username: "chani" }),
        getInteger: () => 50,
        getString: () => null,
      },
      deferReply: vi.fn().mockResolvedValue({}),
      editReply: vi.fn().mockResolvedValue({}),
    } as never);
    expect(run).toHaveBeenCalledWith({ userId: "1", username: "paul" }, { tool: "loans", staff: false, input: { action: "offer", borrowerId: "2", borrowerName: "chani", amount: 50 } });
  });
});
