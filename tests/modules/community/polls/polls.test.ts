import { describe, expect, it, vi } from "vitest";

import type { Poll, PollStorage } from "../../../../src/infrastructure/database/polls/PollRepository.js";
import { PollsUnsupportedError } from "../../../../src/infrastructure/http/dashboard/DashboardPollsClient.js";
import { PollService, bar, buildPollMessage, closingAnnouncement, leaders, parsePollOptions, parseVoteId } from "../../../../src/modules/community/polls/PollService.js";
import { pollVoteReply } from "../../../../src/interaction-handlers/community/polls/poll-vote-button.js";

const GUILD = "200000000000000001";
const base: Poll = {
  id: 7, guildId: GUILD, channelId: "600000000000000001", messageId: "700000000000000007", hostId: "111111111111111111",
  question: "Which day?", options: ["Friday", "Saturday", "Sunday"], roleId: null,
  createdAt: new Date("2026-12-08T18:00:00.000Z"), endsAt: new Date("2026-12-09T18:00:00.000Z"), ended: false, closedAt: null,
};
const closed: Poll = { ...base, ended: true, closedAt: new Date("2026-12-09T18:00:30.000Z") };

function storage(overrides: Partial<PollStorage> = {}): PollStorage {
  return {
    initialize: vi.fn(), create: vi.fn().mockResolvedValue({ ...base, messageId: null }), setMessage: vi.fn(), get: vi.fn().mockResolvedValue(base),
    listActive: vi.fn().mockResolvedValue([]), countActive: vi.fn().mockResolvedValue(0), vote: vi.fn().mockResolvedValue("voted"),
    tally: vi.fn().mockResolvedValue([1, 3, 0]), claimDue: vi.fn().mockResolvedValue([]), endNow: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

function discord() {
  const edit = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn().mockResolvedValue({ id: "700000000000000007" });
  const channel = { isSendable: () => true, send, messages: { fetch: vi.fn().mockResolvedValue({ edit }) } };
  const roles = new Map([["500000000000000001", { name: "Spice Runners" }]]);
  const client = { isReady: () => true, guilds: { cache: new Map([[GUILD, { roles: { cache: roles } }]]) }, channels: { fetch: vi.fn().mockResolvedValue(channel) } };
  return { edit, send, client };
}

const log = () => ({ warn: vi.fn(), error: vi.fn() });

describe("poll answers and buttons", () => {
  it("reads 2 to 10 distinct answers separated by ; or new lines", () => {
    expect(parsePollOptions("Friday; Saturday ;; friday\nSunday")).toEqual(["Friday", "Saturday", "Sunday"]);
    expect(parsePollOptions("Only one")).toBeNull();
    expect(parsePollOptions(Array.from({ length: 11 }, (_, index) => `A${index}`).join(";"))).toBeNull();
    expect(parsePollOptions(`A; ${"x".repeat(81)}`)).toBeNull();
  });

  it("reads only well-formed vote buttons", () => {
    expect(parseVoteId("poll-vote:7:2")).toEqual({ id: 7, option: 2 });
    expect(parseVoteId("poll-vote:7:12")).toBeNull();
    expect(parseVoteId("poll-vote:x:1")).toBeNull();
  });

  it("draws bars, finds every leader and words the closing post", () => {
    expect(bar(0.4)).toBe("▰▰▰▰▱▱▱▱▱▱");
    expect(leaders([2, 2, 1])).toEqual([0, 1]);
    expect(leaders([0, 0])).toEqual([]);
    expect(closingAnnouncement(base, [1, 3, 0])).toContain("The winner is **Saturday** with 3 of 4 votes (75%).");
    expect(closingAnnouncement(base, [2, 2, 0])).toContain("It's a tie between **Friday**, **Saturday**, with 2 votes each.");
    expect(closingAnnouncement(base, [0, 0, 0])).toContain("Nobody voted.");
  });

  it("shows live tallies and one button per answer, then disables them and marks the winner", () => {
    const open = JSON.stringify(buildPollMessage({ ...base, roleId: "500000000000000001" }, [1, 3, 0]));
    expect(open).toContain("75% · 3 votes");
    expect(open).toContain("1 vote");
    expect(open).toContain("members with <@&500000000000000001>");
    expect(open).toContain("poll-vote:7:2");
    const done = JSON.stringify(buildPollMessage(closed, [1, 3, 0]));
    expect(done).toContain("🏆 **Saturday**");
    expect(done).toContain('"disabled":true');
    expect(JSON.stringify(buildPollMessage({ ...base, question: "*bold*" }, [0, 0, 0]))).toContain("\\\\*bold\\\\*");
  });

  it("answers each vote privately", () => {
    expect(pollVoteReply({ outcome: "voted", answer: "Friday" })).toContain("You voted for **Friday**");
    expect(pollVoteReply({ outcome: "moved", answer: "Sunday" })).toContain("moved your vote to **Sunday**");
    expect(pollVoteReply({ outcome: "same", answer: "Sunday" })).toContain("already voted");
    expect(pollVoteReply({ outcome: "closed", answer: "Sunday" })).toBe("This poll has closed.");
    expect(pollVoteReply({ refused: "role", roleId: "5" })).toContain("<@&5>");
    expect(pollVoteReply(null)).toContain("isn't available");
  });
});

describe("PollService", () => {
  it("posts a new poll and sends its first snapshot to the dashboard", async () => {
    const store = storage();
    const { client, send } = discord();
    const reporter = { report: vi.fn().mockResolvedValue(true) };
    const poll = await new PollService(client as never, store, log(), reporter).create({ guildId: GUILD, channelId: base.channelId, hostId: base.hostId, question: base.question, options: base.options, roleId: null, endsAt: base.endsAt });
    expect(send).toHaveBeenCalledOnce();
    expect(store.setMessage).toHaveBeenCalledWith(7, "700000000000000007");
    expect(poll.messageId).toBe("700000000000000007");
    expect(reporter.report).toHaveBeenCalledWith(GUILD, expect.objectContaining({ id: 7, status: "open", options: [{ label: "Friday", votes: 0 }, { label: "Saturday", votes: 0 }, { label: "Sunday", votes: 0 }], url: `https://discord.com/channels/${GUILD}/${base.channelId}/700000000000000007` }));
  });

  it("refuses members without the poll's role and unknown answers, and batches refreshes", async () => {
    const store = storage({ get: vi.fn().mockResolvedValue({ ...base, roleId: "500000000000000001" }) });
    const { client, edit } = discord();
    const reporter = { report: vi.fn().mockResolvedValue(true) };
    const service = new PollService(client as never, store, log(), reporter);
    expect(await service.vote(GUILD, 7, "u", 0, [])).toEqual({ refused: "role", roleId: "500000000000000001" });
    expect(await service.vote(GUILD, 7, "u", 5, ["500000000000000001"])).toBeNull();
    expect(store.vote).not.toHaveBeenCalled();
    expect(await service.vote(GUILD, 7, "u", 1, ["500000000000000001"])).toEqual({ outcome: "voted", answer: "Saturday" });
    expect(await service.vote(GUILD, 7, "v", 1, ["500000000000000001"])).toEqual({ outcome: "voted", answer: "Saturday" });
    await service.tick();
    expect(edit).toHaveBeenCalledOnce();
    expect(reporter.report).toHaveBeenCalledOnce();
    expect(reporter.report.mock.calls[0]![1]).toMatchObject({ role: "Spice Runners", options: [{ votes: 1 }, { votes: 3 }, { votes: 0 }] });
  });

  it("closes due polls once, posts the result and sends the closed snapshot", async () => {
    const store = storage({ claimDue: vi.fn().mockResolvedValueOnce([closed]).mockResolvedValue([]) });
    const { client, send, edit } = discord();
    const reporter = { report: vi.fn().mockResolvedValue(true) };
    await new PollService(client as never, store, log(), reporter).tick();
    expect(edit).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0].content).toContain("The winner is **Saturday**");
    expect(send.mock.calls[0]![0].allowedMentions).toEqual({ parse: [] });
    expect(reporter.report.mock.calls[0]![1]).toMatchObject({ status: "closed", closedAt: "2026-12-09T18:00:30.000Z" });
  });

  it("retries a failed snapshot on the next tick, logging once, and stops for a dashboard without the route", async () => {
    const store = storage({ endNow: vi.fn().mockResolvedValue(closed) });
    const { client } = discord();
    const logger = log();
    const reporter = { report: vi.fn().mockRejectedValueOnce(new Error("HTTP 503")).mockRejectedValueOnce(new Error("HTTP 503")).mockResolvedValue(true) };
    const service = new PollService(client as never, store, logger, reporter);
    await service.endNow(GUILD, 7);
    await service.tick();
    await service.tick();
    expect(reporter.report).toHaveBeenCalledTimes(3);
    expect(logger.warn).toHaveBeenCalledOnce();
    await service.tick();
    expect(reporter.report).toHaveBeenCalledTimes(3);

    const gone = { report: vi.fn().mockRejectedValue(new PollsUnsupportedError()) };
    const quiet = new PollService(client as never, store, logger, gone);
    await quiet.endNow(GUILD, 7);
    await quiet.endNow(GUILD, 7);
    expect(gone.report).toHaveBeenCalledOnce();
  });

  it("does not record votes on a poll that has ended", async () => {
    const store = storage({ get: vi.fn().mockResolvedValue(closed) });
    expect(await new PollService(discord().client as never, store, log()).vote(GUILD, 7, "u", 0, [])).toEqual({ outcome: "closed", answer: "Friday" });
    expect(store.vote).not.toHaveBeenCalled();
  });
});
