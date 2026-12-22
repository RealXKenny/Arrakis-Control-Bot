import { describe, expect, it, vi } from "vitest";

import { groupedAction as caseAction } from "../../../../src/command-actions/moderation/cases/case.js";
import { groupedAction as casesAction } from "../../../../src/command-actions/moderation/cases/cases.js";
import { caseLine } from "../../../../src/modules/moderation/cases/recordCase.js";
import { groupedAction as reportAction } from "../../../../src/command-actions/moderation/cases/report.js";

const entry = { number: 3, guildId: "g", action: "ban" as const, userId: "u", moderatorId: "m", reason: "Cheating", detail: "", createdAt: new Date(1_000) };

const interaction = (cases: unknown) => ({
  inGuild: () => true,
  guildId: "g",
  options: { getInteger: () => 3, getUser: () => ({ id: "u", tag: "Member#0001" }) },
  client: { moderationCases: cases },
  deferReply: vi.fn(() => Promise.resolve()),
  editReply: vi.fn(() => Promise.resolve()),
});

const replyText = (mock: ReturnType<typeof vi.fn>): string => JSON.stringify(mock.mock.calls.at(-1));

describe("/moderation case and cases", () => {
  it("shows a case privately", async () => {
    const find = vi.fn(() => Promise.resolve(entry));
    const it_ = interaction({ find, evidence: () => Promise.resolve([{ addedBy: "m", note: "screenshot", createdAt: new Date(2_000) }]) });
    await caseAction.execute(it_ as never);
    expect(it_.deferReply).toHaveBeenCalledWith({ flags: 64 });
    expect(find).toHaveBeenCalledWith("g", 3);
    expect(replyText(it_.editReply)).toContain("Case #3: Ban");
    expect(replyText(it_.editReply)).toContain("Cheating");
    expect(replyText(it_.editReply)).toContain("screenshot");
  });

  it("says when a number does not exist and when the database is off", async () => {
    const missing = interaction({ find: () => Promise.resolve(null) });
    await caseAction.execute(missing as never);
    expect(replyText(missing.editReply)).toContain("does not exist");
    const off = interaction(undefined);
    await casesAction.execute(off as never);
    expect(replyText(off.editReply)).toContain("DATABASE_URL");
  });

  it("lists a member's cases", async () => {
    const it_ = interaction({ forMember: () => Promise.resolve({ cases: [entry], total: 20 }) });
    await casesAction.execute(it_ as never);
    expect(replyText(it_.editReply)).toContain("#3 · Ban");
    expect(replyText(it_.editReply)).toContain("Showing the newest 15");
  });

  it("never fails a finished action when the case cannot be saved", async () => {
    const client = { moderationCases: { add: () => Promise.reject(new Error("down")) } };
    await expect(caseLine(client as never, entry)).resolves.toBe("No case number: it could not be saved");
    await expect(caseLine({} as never, entry)).resolves.toBeNull();
    await expect(caseLine({ moderationCases: { add: () => Promise.resolve(entry) } } as never, entry)).resolves.toBe("Case #3");
  });
});

describe("/moderation report", () => {
  it("totals a New York year by kind", async () => {
    const totals = vi.fn(() => Promise.resolve({ ban: 2, warn: 3 }));
    const byModerator = vi.fn(() => Promise.resolve([{ moderatorId: "7", count: 5 }]));
    const it_ = interaction({ totals, byModerator });
    it_.options.getInteger = () => 2026;
    Object.assign(it_.options, { getString: () => null });
    await reportAction.execute(it_ as never);
    expect(totals).toHaveBeenCalledWith("g", new Date("2026-01-01T05:00:00Z"), new Date("2027-01-01T05:00:00Z"));
    expect(replyText(it_.editReply)).toContain("Total cases:** 5");
    expect(replyText(it_.editReply)).toContain("<@7>: 5");
  });
});
