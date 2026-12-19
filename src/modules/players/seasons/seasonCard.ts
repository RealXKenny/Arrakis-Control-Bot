import { ButtonBuilder, ButtonStyle } from "discord.js";

import type { SeasonPass, SeasonRewardState, SeasonView } from "../../../infrastructure/http/dashboard/DashboardSeasonClient.js";

/**
 * Text for `/season` (#134). Pure functions over the dashboard's season pass summary so every case is unit-tested
 * without Discord. Each line is a phrase on its own (see `botPhraseRows`), so the reply is translated line by line into
 * the member's language; season and reward names are the dashboard's and stay as they are.
 */

/** At most this many unlocked rewards are listed (the newest levels); the rest are counted on one line. */
export const SHOWN_REWARDS = 15;

const count = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const at = (ms: number, style: "F" | "R" | "D") => `<t:${Math.floor(ms / 1000)}:${style}>`;
/** Names come from the dashboard; keep them from breaking Discord markdown or the line templates. */
const plain = (name: string): string => name.replace(/[*_~`|>\\]/g, "").replace(/\s+/g, " ").trim();

/** One unlocked reward's line. A pending delivery counts as ready: the member claims it again on the dashboard. */
export function rewardLine(name: string, level: number, state: SeasonRewardState): string {
  const shown = plain(name);
  switch (state) {
    case "claimed":
      return `✅ ${shown} · level ${count(level)} · claimed`;
    case "available":
    case "pending":
      return `🎁 ${shown} · level ${count(level)} · ready to claim on the dashboard`;
    case "claiming":
      return `⏳ ${shown} · level ${count(level)} · delivery in progress`;
    case "uncertain":
      return `⚠️ ${shown} · level ${count(level)} · staff are checking the delivery`;
    case "unavailable":
      return `✖️ ${shown} · level ${count(level)} · no longer available`;
  }
}

function progressLines(pass: SeasonPass): string[] {
  const lines = [`**Level:** ${count(pass.level)} of ${count(pass.maxLevel)}`];
  lines.push(pass.nextLevelXp === null
    ? `**Points:** ${count(pass.xp)} · top level reached`
    : `**Points:** ${count(pass.xp)} of ${count(pass.nextLevelXp)} for the next level`);
  lines.push(pass.nextReward
    ? `**Next reward:** ${plain(pass.nextReward.name)} at level ${count(pass.nextReward.level)}`
    : "Every reward is unlocked.");
  return lines;
}

function rewardLines(pass: SeasonPass): string[] {
  if (!pass.rewards.length) return [];
  const shown = pass.rewards.slice(-SHOWN_REWARDS);
  const lines = ["", `**Rewards:** ${count(pass.claimed)} claimed, ${count(pass.ready)} ready to claim`];
  const earlier = pass.rewards.length - shown.length;
  if (earlier > 0) lines.push(`-# and ${count(earlier)} earlier rewards on the dashboard`);
  lines.push(...shown.map((reward) => rewardLine(reward.name, reward.level, reward.state)));
  return lines;
}

/**
 * The `/season` reply body.
 * @param view The dashboard's answer: the member's pass, or `pass: null` while no season has been published.
 * @param now Used only to choose between "ends" and "ended" wording for the season's end time.
 */
export function seasonBody(view: SeasonView, now = Date.now()): string {
  const pass = view.pass;
  if (!pass) return "No season is running right now. A new season pass appears on the dashboard when it starts.";
  const lines = [`**${plain(pass.season.name)}** · Season ${count(pass.season.number)}`];
  if (pass.season.state === "scheduled") {
    lines.push(`This season starts ${at(pass.season.startsAt, "F")} (${at(pass.season.startsAt, "R")}).`);
    return lines.join("\n");
  }
  lines.push(...progressLines(pass));
  if (pass.season.state === "active" && pass.season.endsAt > now) lines.push(`The season ends ${at(pass.season.endsAt, "R")}.`);
  else lines.push("This season has ended. Rewards you unlocked can still be claimed on the dashboard.");
  lines.push(...rewardLines(pass));
  lines.push("-# Points count up when you open the season pass on the dashboard, which checks your newest progress.");
  return lines.join("\n");
}

/** The link button to the dashboard's season pass (the URL is already checked to be on the dashboard's origin). */
export function seasonPassButton(url: string): ButtonBuilder {
  return new ButtonBuilder().setLabel("Open the season pass").setStyle(ButtonStyle.Link).setURL(url);
}

/** Readable text for a dashboard refusal of `/season`; unknown codes show the dashboard's own reason. */
export function seasonRefusalText(code: string, reason: string): string {
  switch (code) {
    case "RESTRICTED":
      return "Your dashboard access is restricted, so the season pass is not available to you.";
    case "WRONG_GUILD":
      return "The season pass only works on the community server.";
    case "RATE_LIMITED":
      return "You are going too fast. Try again in a moment.";
    default:
      return reason;
  }
}
