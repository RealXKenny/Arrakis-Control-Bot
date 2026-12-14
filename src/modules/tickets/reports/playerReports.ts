import { ButtonBuilder, ButtonStyle, LabelBuilder, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

import type { TicketIntake } from "../../../infrastructure/database/tickets/TicketRepository.js";
import type { PlayerReport, PlayerReportOutcome } from "../../../infrastructure/database/tickets/PlayerReportRepository.js";
import { isRecord } from "../../../shared/validation/isRecord.js";
import { escapeDiscordText } from "../ticketArchive.js";
import { PLAYER_REPORT_CATEGORY, PLAYER_REPORT_LABEL } from "../ticketCategories.js";

/**
 * Player reports are tickets of the "Report a Player" category with their own form, two staff buttons (combat log and
 * verdict) and a row in `bot_player_reports`. The verdict is recorded only; sanctions stay with `/moderation`.
 */
const SNOWFLAKE = /^\d{15,25}$/;

const REPORT_OUTCOMES: ReadonlyArray<{ value: PlayerReportOutcome; label: string; description: string; reporterLine: string }> = [
  { value: "action-taken", label: "Action taken", description: "Staff sanctioned the player (timeout, kick, ban or in game)", reporterLine: "Staff reviewed this report and took action." },
  { value: "warning", label: "Warning given", description: "The player was warned", reporterLine: "Staff reviewed this report and warned the player." },
  { value: "no-action", label: "No rule broken", description: "Reviewed; nothing against the rules", reporterLine: "Staff reviewed this report and found no rule was broken." },
  { value: "insufficient-evidence", label: "Not enough evidence", description: "Could not be confirmed with what was provided", reporterLine: "Staff reviewed this report but could not confirm it with the evidence available." },
  { value: "duplicate", label: "Duplicate report", description: "Already handled in another report", reporterLine: "Staff reviewed this report; it was already handled in another report." },
];

function getOutcome(value: string | undefined): (typeof REPORT_OUTCOMES)[number] | null {
  return REPORT_OUTCOMES.find((outcome) => outcome.value === value) ?? null;
}

/** `ticket-create-modal:player-report[:<reported Discord user id>]` */
function buildPlayerReportModal(target?: { id: string; name: string }): ModalBuilder {
  const reported = new TextInputBuilder().setCustomId("report-player").setStyle(TextInputStyle.Short).setPlaceholder("In-game character name, or Discord name").setMinLength(2).setMaxLength(64).setRequired(true);
  if (target?.name) reported.setValue(target.name.slice(0, 64));
  const happened = new TextInputBuilder().setCustomId("report-details").setStyle(TextInputStyle.Paragraph).setPlaceholder("What did they do? Cheating, griefing, harassment, exploiting...").setMinLength(20).setMaxLength(1000).setRequired(true);
  const when = new TextInputBuilder().setCustomId("report-when").setStyle(TextInputStyle.Short).setPlaceholder("e.g. Today around 9 PM, Deep Desert sector E5").setMinLength(3).setMaxLength(200).setRequired(true);
  const evidence = new TextInputBuilder().setCustomId("report-evidence").setStyle(TextInputStyle.Paragraph).setPlaceholder("Links to clips or screenshots. You can also upload files in the ticket.").setMaxLength(1000).setRequired(false);

  return new ModalBuilder()
    .setCustomId(`ticket-create-modal:${PLAYER_REPORT_CATEGORY}${target && SNOWFLAKE.test(target.id) ? `:${target.id}` : ""}`)
    .setTitle(PLAYER_REPORT_LABEL)
    .addLabelComponents(
      new LabelBuilder().setLabel("Player").setDescription("Who are you reporting?").setTextInputComponent(reported),
      new LabelBuilder().setLabel("What happened").setDescription("Staff only see what you write here and in the ticket.").setTextInputComponent(happened),
      new LabelBuilder().setLabel("When and where").setDescription("Time and place in game, as best you remember.").setTextInputComponent(when),
      new LabelBuilder().setLabel("Evidence").setDescription("Optional. Clips and screenshots help a lot.").setTextInputComponent(evidence),
    );
}

interface PlayerReportIntake {
  intake: TicketIntake;
  reportedName: string;
  reportedUserId: string | null;
}

/** Maps the report form onto the ticket's columns, so the transcript, archive and review keep working unchanged. */
function playerReportIntake(fields: { player: string; details: string; when: string; evidence: string }, customId: string, reporterId: string): PlayerReportIntake {
  const reportedName = fields.player.trim().replace(/\s+/g, " ").slice(0, 64);
  const target = customId.split(":")[2];
  const reportedUserId = target && SNOWFLAKE.test(target) && target !== reporterId ? target : null;
  return {
    intake: {
      subject: `Report: ${reportedName}`.slice(0, 100),
      category: PLAYER_REPORT_LABEL,
      description: fields.details.trim(),
      stepsTried: fields.evidence.trim(),
      impact: fields.when.trim(),
    },
    reportedName,
    reportedUserId,
  };
}

function playerReportButtons(ticketId: number): ButtonBuilder[] {
  return [
    new ButtonBuilder().setCustomId(`player-report:combat:${ticketId}`).setLabel("Combat log").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`player-report:verdict:${ticketId}`).setLabel("Record verdict").setStyle(ButtonStyle.Success),
  ];
}

/** `player-report:<action>:<ticket id>` or `player-report-verdict-modal:<ticket id>` */
function parseReportTicketId(customId: string): number | null {
  const value = customId.split(":").at(-1);
  if (!value || !/^\d{1,15}$/.test(value)) return null;
  const id = Number(value);
  return id > 0 ? id : null;
}

function buildVerdictModal(ticketId: number, reportedName: string): ModalBuilder {
  const outcome = new StringSelectMenuBuilder()
    .setCustomId("report-outcome")
    .setPlaceholder("Choose the outcome")
    .setRequired(true)
    .setOptions(REPORT_OUTCOMES.map((item) => ({ label: item.label, value: item.value, description: item.description })));
  const note = new TextInputBuilder().setCustomId("report-note").setStyle(TextInputStyle.Paragraph).setPlaceholder("What you checked and why. Goes to the staff log and the dashboard, not to the reporter.").setMaxLength(500).setRequired(false);
  return new ModalBuilder()
    .setCustomId(`player-report-verdict-modal:${ticketId}`)
    .setTitle(`Verdict: ${reportedName}`.slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel("Outcome").setDescription("Recorded only. Apply any sanction with /moderation first.").setStringSelectMenuComponent(outcome),
      new LabelBuilder().setLabel("Staff note").setDescription("Optional.").setTextInputComponent(note),
    );
}

interface CombatKill {
  at: number;
  killer: string;
  victim: string;
}

interface CombatSummary {
  /** False when the Console does not record combat. */
  supported: boolean;
  /** Null when the character has no recorded PvP at all. */
  totals: { name: string; kills: number; deaths: number } | null;
  /** Recent PvP kills the character was part of, newest first. */
  recent: CombatKill[];
}

const fold = (value: string): string => value.trim().toLocaleLowerCase("en-US");
const count = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null);

function killTime(value: unknown): number | null {
  const at = typeof value === "string" || typeof value === "number" ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(at) && at > 0 ? at : null;
}

/**
 * The reported character's PvP from `GET /api/players/combat` (`leaderboardLimit=all`): its totals row and the recent
 * kills it was part of, matched by exact character name (case-insensitive). Controller ids are never shown.
 */
function summarizeCombat(response: unknown, characterName: string): CombatSummary {
  if (!isRecord(response)) throw new Error("Invalid combat history response.");
  if (!Array.isArray(response.leaderboard)) {
    if (response.supported === false) return { supported: false, totals: null, recent: [] };
    throw new Error("Invalid combat history response.");
  }
  const wanted = fold(characterName);
  let totals: CombatSummary["totals"] = null;
  for (const row of response.leaderboard) {
    if (!isRecord(row) || typeof row.name !== "string" || fold(row.name) !== wanted) continue;
    const kills = count(row.kills);
    const deaths = count(row.deaths);
    if (kills !== null && deaths !== null) totals = { name: row.name.trim(), kills, deaths };
    break;
  }
  const recent: CombatKill[] = [];
  for (const value of Array.isArray(response.recentKills) ? response.recentKills : []) {
    if (!isRecord(value)) continue;
    const at = killTime(value.time ?? value.at);
    const killer = typeof value.killer === "string" ? value.killer.trim() : "";
    const victim = typeof value.victim === "string" ? value.victim.trim() : "";
    if (at === null || (fold(killer) !== wanted && fold(victim) !== wanted)) continue;
    recent.push({ at, killer: killer || "Unknown player", victim: victim || "Unknown player" });
  }
  recent.sort((a, b) => b.at - a.at);
  return { supported: response.supported !== false || response.leaderboard.length > 0, totals, recent: recent.slice(0, 15) };
}

function formatCombatLog(characterName: string, summary: CombatSummary): string {
  const name = escapeDiscordText(characterName);
  if (!summary.supported) return `## Combat log: ${name}\nThis server does not record PvP combat yet.`;
  const lines = [`## Combat log: ${name}`];
  lines.push(summary.totals ? `**PvP kills:** ${summary.totals.kills} · **PvP deaths:** ${summary.totals.deaths}` : "No recorded PvP kills or deaths for a character with exactly this name. Check the spelling with the reporter.");
  if (summary.recent.length) {
    lines.push("### Recent PvP kills involving them");
    for (const kill of summary.recent) {
      const seconds = Math.floor(kill.at / 1000);
      const role = fold(kill.killer) === fold(characterName) ? "killed" : "was killed by";
      const other = role === "killed" ? kill.victim : kill.killer;
      lines.push(`- <t:${seconds}:f> (<t:${seconds}:R>): ${name} ${role} **${escapeDiscordText(other)}**`);
    }
  } else if (summary.totals) {
    lines.push("None of the most recent server-wide kills involve them.");
  }
  lines.push("-# From the Console's recorded combat history (player kills only; storms, sandworms and falls are left out).");
  return lines.join("\n");
}

function formatVerdictNotice(report: PlayerReport): string {
  const outcome = getOutcome(report.outcome ?? undefined);
  return [`### Report reviewed`, outcome?.reporterLine ?? "Staff reviewed this report.", `-# Recorded by <@${report.resolvedBy ?? "0"}>. Thanks for helping keep the server fair.`].join("\n");
}

function formatVerdictLog(report: PlayerReport): string[] {
  const outcome = getOutcome(report.outcome ?? undefined);
  return [
    `**Ticket:** #${report.ticketId}`,
    `**Reported:** ${escapeDiscordText(report.reportedName)}${report.reportedUserId ? ` (<@${report.reportedUserId}>)` : ""}`,
    `**Reporter:** <@${report.reporterId}>`,
    `**Outcome:** ${outcome?.label ?? "Unknown"}`,
    `**Recorded by:** <@${report.resolvedBy ?? "0"}>`,
    `**Note:** ${report.note ? escapeDiscordText(report.note) : "None"}`,
  ];
}

export {
  REPORT_OUTCOMES,
  buildPlayerReportModal,
  buildVerdictModal,
  formatCombatLog,
  formatVerdictLog,
  formatVerdictNotice,
  getOutcome,
  parseReportTicketId,
  playerReportButtons,
  playerReportIntake,
  summarizeCombat,
};
export type { CombatSummary, PlayerReportIntake };
