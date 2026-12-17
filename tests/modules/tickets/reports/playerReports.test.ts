import { describe, expect, it } from "vitest";

import type { TicketRecord } from "../../../../src/infrastructure/database/tickets/TicketRepository.js";
import type { PlayerReport } from "../../../../src/infrastructure/database/tickets/PlayerReportRepository.js";
import {
  REPORT_OUTCOMES,
  buildPlayerReportModal,
  buildVerdictModal,
  formatCombatLog,
  formatVerdictLog,
  formatVerdictNotice,
  parseReportTicketId,
  playerReportIntake,
  summarizeCombat,
} from "../../../../src/modules/tickets/reports/playerReports.js";
import { PLAYER_REPORT_LABEL, ticketFieldLabels } from "../../../../src/modules/tickets/ticketCategories.js";
import { buildTicketArchiveContainer } from "../../../../src/modules/tickets/ticketArchive.js";
import { buildTicketCard, buildTicketTranscript } from "../../../../src/modules/tickets/ticketService.js";
import type { GuildMember } from "discord.js";

const TARGET = "123456789012345678";
const REPORTER = "223456789012345678";

describe("player report form", () => {
  it("opens the report form, with a reported member filled in and bound to the custom ID", () => {
    const plain = buildPlayerReportModal().toJSON();
    expect(plain.custom_id).toBe("ticket-create-modal:player-report");
    const targeted = buildPlayerReportModal({ id: TARGET, name: "Feyd" }).toJSON();
    expect(targeted.custom_id).toBe(`ticket-create-modal:player-report:${TARGET}`);
    expect(JSON.stringify(targeted)).toContain('"value":"Feyd"');
    expect(buildPlayerReportModal({ id: "not-a-snowflake", name: "X" }).toJSON().custom_id).toBe("ticket-create-modal:player-report");
  });

  it("maps the answers onto the ticket columns and keeps a valid reported member only", () => {
    const fields = { player: "  Feyd   Rautha ", details: "Camped the spawn and killed new players for an hour.", when: "Today 9 PM, E5", evidence: "https://clips.example.com/1" };
    const report = playerReportIntake(fields, `ticket-create-modal:player-report:${TARGET}`, REPORTER);
    expect(report).toEqual({
      intake: { subject: "Report: Feyd Rautha", category: PLAYER_REPORT_LABEL, description: fields.details, stepsTried: fields.evidence, impact: fields.when },
      reportedName: "Feyd Rautha",
      reportedUserId: TARGET,
    });
    expect(playerReportIntake(fields, `ticket-create-modal:player-report:${REPORTER}`, REPORTER).reportedUserId).toBeNull();
    expect(playerReportIntake(fields, "ticket-create-modal:player-report:abc", REPORTER).reportedUserId).toBeNull();
    expect(playerReportIntake(fields, "ticket-create-modal:player-report", REPORTER).reportedUserId).toBeNull();
  });

  it("labels report answers as a report everywhere the ticket shows them", () => {
    expect(ticketFieldLabels(PLAYER_REPORT_LABEL)).toEqual({ description: "What happened", stepsTried: "Evidence", impact: "When and where" });
    expect(ticketFieldLabels("Technical Support").stepsTried).toBe("Steps already tried");
    const ticket = reportTicket();
    const card = JSON.stringify(buildTicketCard(ticket).toJSON());
    expect(card).toContain("What happened");
    expect(card).toContain("player-report:combat:7");
    expect(card).toContain("player-report:verdict:7");
    expect(JSON.stringify(buildTicketCard({ ...ticket, category: "Technical Support" }).toJSON())).not.toContain("player-report:");
    expect(JSON.stringify(buildTicketArchiveContainer({ ...ticket, status: "closed" }).toJSON())).toContain("**Evidence:**");
    const closer = { id: "staff", user: { tag: "Staff" }, roles: { cache: { has: () => false } } } as unknown as GuildMember;
    expect(buildTicketTranscript(ticket, closer, [])).toContain("When and where: Today 9 PM");
  });
});

describe("verdict form", () => {
  it("offers every outcome in a required select and parses report ids from both custom IDs", () => {
    const modal = JSON.stringify(buildVerdictModal(7, "Feyd").toJSON());
    expect(modal).toContain('"custom_id":"player-report-verdict-modal:7"');
    for (const outcome of REPORT_OUTCOMES) expect(modal).toContain(`"value":"${outcome.value}"`);
    expect(parseReportTicketId("player-report:verdict:7")).toBe(7);
    expect(parseReportTicketId("player-report-verdict-modal:42")).toBe(42);
    expect(parseReportTicketId("player-report:verdict:0")).toBeNull();
    expect(parseReportTicketId("player-report:verdict:x")).toBeNull();
  });

  it("tells the reporter the outcome without the staff note, and logs everything for staff", () => {
    const report = resolvedReport({ note: "Two clips confirm it" });
    expect(formatVerdictNotice(report)).toContain("took action");
    expect(formatVerdictNotice(report)).not.toContain("Two clips");
    const log = formatVerdictLog(report).join("\n");
    expect(log).toContain("Action taken");
    expect(log).toContain("Two clips confirm it");
    expect(log).toContain(`<@${TARGET}>`);
  });
});

describe("combat log", () => {
  const board = {
    supported: true,
    leaderboard: [{ name: "Feyd", kills: 12, deaths: 3, controllerId: 987654321 }, { name: "Paul", kills: 1, deaths: 5 }],
    recentKills: [
      { time: "2026-12-12T20:00:00.000Z", killer: "Feyd", victim: "Paul" },
      { time: "2026-12-12T21:00:00.000Z", killer: "Paul", victim: "feyd" },
      { time: "2026-12-12T22:00:00.000Z", killer: "Jessica", victim: "Paul" },
      { time: "nonsense", killer: "Feyd", victim: "Paul" },
    ],
  };

  it("keeps only the reported character's totals and kills, newest first, matched by name", () => {
    const summary = summarizeCombat(board, "FEYD");
    expect(summary.totals).toEqual({ name: "Feyd", kills: 12, deaths: 3 });
    expect(summary.recent.map((kill) => [kill.killer, kill.victim])).toEqual([["Paul", "feyd"], ["Feyd", "Paul"]]);
    const text = formatCombatLog("Feyd", summary);
    expect(text).toContain("**PvP kills:** 12");
    expect(text).toContain("Feyd killed **Paul**");
    expect(text).toContain("Feyd was killed by **Paul**");
    expect(text).not.toContain("controllerId");
    expect(text).not.toContain("987654321");
  });

  it("explains an unknown name, an unsupported Console and refuses a malformed answer", () => {
    expect(formatCombatLog("Nobody", summarizeCombat(board, "Nobody"))).toContain("exactly this name");
    expect(formatCombatLog("Feyd", summarizeCombat({ supported: false }, "Feyd"))).toContain("does not record PvP");
    expect(() => summarizeCombat({ leaderboard: "x" }, "Feyd")).toThrow();
    expect(() => summarizeCombat(null, "Feyd")).toThrow();
  });
});

function resolvedReport(overrides: Partial<PlayerReport> = {}): PlayerReport {
  return {
    ticketId: 7,
    guildId: "guild",
    reporterId: REPORTER,
    reportedName: "Feyd",
    reportedUserId: TARGET,
    createdAt: new Date("2026-12-08T19:00:00.000Z"),
    outcome: "action-taken",
    note: null,
    resolvedBy: "400000000000000001",
    resolvedByName: "Gurney",
    resolvedAt: new Date("2026-12-08T20:00:00.000Z"),
    dashboardSentAt: null,
    ...overrides,
  };
}

function reportTicket(): TicketRecord {
  return {
    id: 7, guildId: "guild", channelId: "channel", ticketMessageId: "message", openerId: REPORTER,
    subject: "Report: Feyd", category: PLAYER_REPORT_LABEL, description: "Camped the spawn", stepsTried: "https://clips.example.com/1", impact: "Today 9 PM, E5",
    duneLookupStatus: "unlinked", duneAccount: null, status: "open", createdAt: new Date(0), closedAt: null, closedBy: null, claimedBy: null, claimedAt: null,
    transcript: null, transcriptCreatedAt: null, transcriptMessageCount: 0, reviewRating: null, reviewResolved: null, reviewComment: null, reviewedAt: null,
    archiveChannelId: null, archiveMessageId: null, assistantState: "off", assistantReplies: 0, handedOffAt: null, handoffReason: null, transcriptUrl: null,
  };
}

