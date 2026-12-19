import type { StreakCollection, StreakView } from "../../../infrastructure/http/dashboard/DashboardStreaksClient.js";
import { formatSolaris } from "../bank/bankCard.js";

/**
 * Text for `/daily` (#72). Pure functions over the dashboard's streak answer so every case is unit-tested without
 * Discord. Each line is a phrase on its own (see `botPhraseRows`), so the reply is translated line by line.
 */

/** Sums decimal Solaris strings without losing precision (rewards stay strings end to end). */
export function sumSolaris(amounts: readonly string[]): string {
  return amounts.reduce((total, amount) => total + BigInt(amount), 0n).toString();
}

/** Uncollected streak days the dashboard reports for the member. */
export function availableRewards(view: StreakView): string[] {
  return view.rewards.filter((reward) => reward.state === "available").map((reward) => reward.amount);
}

/**
 * `/daily` collects on its own when there is something to collect and the bank can take it: the member asked for
 * their daily reward, and a second button press would only add a step. Unlinked members and a closed bank never
 * reach the collect call, so the dashboard is asked once.
 */
export function shouldCollect(view: StreakView): boolean {
  return view.linked && view.bankOpen && availableRewards(view).length > 0;
}

/** A Discord relative timestamp for the end of the running streak day. */
const relative = (at: number) => `<t:${Math.floor(at / 1000)}:R>`;

/**
 * The `/daily` reply body.
 * @param view The member's streak, after collecting when that happened.
 * @param collected What this command just paid into the bank, or `null` when nothing was collected.
 */
export function dailyBody(view: StreakView, collected: StreakCollection | null): string {
  if (!view.linked) {
    return [
      "Link your game character with the player link panel to start a daily streak.",
      "Every day you play in game keeps your streak going and earns Solaris for your bank.",
      `-# Your streak on the dashboard: ${view.url}`,
    ].join("\n");
  }
  const lines = [`**Current streak:** ${view.streak}`, `**Best streak:** ${view.best}`];
  if (view.playedToday) lines.push(`You have played today. This streak day ends ${relative(view.dayEndsAt)}.`);
  else if (view.streak > 0) lines.push(`Play in game before ${relative(view.dayEndsAt)} to keep your streak going.`);
  else lines.push(`Play in game before ${relative(view.dayEndsAt)} to start a new streak.`);

  if (collected && collected.days > 0) lines.push(`Collected **${formatSolaris(collected.amount)} Solaris** into your bank.`);
  if (collected?.full) lines.push("Your bank is full, so some rewards still wait. Withdraw some Solaris, then run /daily again.");
  const waiting = availableRewards(view);
  if (waiting.length && !view.bankOpen) {
    lines.push(`**${formatSolaris(sumSolaris(waiting))} Solaris** in streak rewards waits for you. The bank is closed right now, so it cannot be collected yet.`);
  }
  lines.push(`Your next streak day pays **${formatSolaris(view.nextReward)} Solaris**.`);
  lines.push(`-# Your streak on the dashboard: ${view.url}`);
  return lines.join("\n");
}

/** Readable text for a dashboard refusal of `/daily`; unknown codes show the dashboard's own reason. */
export function dailyRefusalText(code: string, reason: string): string {
  switch (code) {
    case "NOT_LINKED":
      return "Link your game character with the player link panel first, then try again.";
    case "RESTRICTED":
      return "Your dashboard access is restricted, so daily streaks are not available to you.";
    case "WRONG_GUILD":
      return "Daily streaks only work on the community server.";
    case "FEATURE_DISABLED":
      return "The bank is closed, so streak rewards cannot be collected yet. They wait for you.";
    case "STREAK_CONFLICT":
      return "Your bank cannot hold that much Solaris. Withdraw some first; the rewards wait for you.";
    default:
      return reason;
  }
}
