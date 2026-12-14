import type { Bounty, BountyBoard, BountyRefusal } from "../../../infrastructure/http/dashboard/DashboardBountyClient.js";
import { formatSolaris } from "../bank/bankCard.js";

/** Bounties shown in one `/bounty board` answer; the rest are on the dashboard's Bounties tab. */
export const BOUNTY_CARD_ROWS = 10;

const escape = (text: string) => text.replace(/[*_`~|>#@\\[\]()<]/g, "\\$&");
const stamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

function bountyLine(bounty: Bounty): string {
  const head = `• **${escape(bounty.targetName)}**: ${formatSolaris(bounty.amount)} Solaris`;
  if (bounty.state === "won" && bounty.kill) {
    const killer = bounty.kill.killerName ? escape(bounty.kill.killerName) : "?";
    return `${head} · killed by ${killer} ${stamp(bounty.kill.at)}${bounty.collectable ? " · **yours to collect**" : ""}`;
  }
  return `${head} · ends ${stamp(bounty.expiresAt)}`;
}

/** The `/bounty board` body in English; the bot's translator turns each fixed line into the member's language. */
export function bountyBoardBody(board: BountyBoard, url: string): string {
  const sections: string[] = [];
  if (!board.board.length) sections.push("No bounties are up right now.");
  else {
    const lines = board.board.slice(0, BOUNTY_CARD_ROWS).map(bountyLine);
    if (board.board.length > BOUNTY_CARD_ROWS) lines.push(`-# And ${board.board.length - BOUNTY_CARD_ROWS} more on the dashboard.`);
    sections.push(`**Open bounties**\n${lines.join("\n")}`);
  }
  if (board.mine.length) sections.push(`**Your bounties**\n${board.mine.map(bountyLine).join("\n")}`);
  const notes = [
    board.bankOpen
      ? board.linked
        ? "-# Post one with `/bounty post`. The Solaris are held in your bank until the target is killed in PvP or the bounty runs out."
        : "-# Link your game character with the player link panel to post and collect bounties."
      : "-# The player bank is closed, so bounties are paused.",
    `-# Minimum ${formatSolaris(String(board.limits.min))} Solaris · ${board.limits.days} days · ${board.limits.claimHours} hours to collect · ${url}`,
  ];
  sections.push(notes.join("\n"));
  return sections.join("\n\n");
}

export function postedBody(bounty: Bounty, url: string): string {
  return `Your bounty of **${formatSolaris(bounty.amount)} Solaris** on **${escape(bounty.targetName)}** is up. The Solaris are held in your bank until someone kills them in PvP, or the bounty runs out ${stamp(bounty.expiresAt)} and they come back.\n-# ${url}`;
}

export function cancelledBody(bounty: Bounty): string {
  return `Your bounty on **${escape(bounty.targetName)}** was taken down. The ${formatSolaris(bounty.amount)} Solaris went back into your bank.`;
}

/** What `/bounty collect` did: each paid bounty and each refusal in the dashboard's own words. */
export function collectBody(claimed: readonly Bounty[], refused: readonly BountyRefusal[], url: string): { body: string; ok: boolean | null } {
  if (!claimed.length && !refused.length) {
    return { body: `You have no bounties to collect. A bounty is yours once the board records your PvP kill of its target, usually within a minute.\n-# ${url}`, ok: null };
  }
  const lines: string[] = [];
  if (claimed.length) {
    const total = claimed.reduce((sum, bounty) => sum + BigInt(bounty.amount), 0n);
    lines.push(`**${formatSolaris(total.toString())} Solaris** were paid into your player bank.`);
    for (const bounty of claimed) lines.push(`• ${escape(bounty.targetName)}: ${formatSolaris(bounty.amount)} Solaris`);
  }
  for (const refusal of refused) lines.push(`• ${escape(refusal.targetName)}: ${escape(refusal.error)}`);
  lines.push(`-# ${url}`);
  return { body: lines.join("\n"), ok: claimed.length ? true : false };
}

/** Autocomplete choices for `/bounty cancel`: the member's own open bounties. */
export function ownBountyChoices(bounties: readonly Bounty[], query: string): Array<{ name: string; value: string }> {
  const needle = query.trim().toLowerCase();
  return bounties
    .filter((bounty) => bounty.mine && bounty.state === "open" && (!needle || bounty.targetName.toLowerCase().includes(needle)))
    .slice(0, 25)
    .map((bounty) => ({ name: `${bounty.targetName}: ${formatSolaris(bounty.amount)} Solaris`.slice(0, 100), value: bounty.id }));
}

/** One idempotency key per Discord command, so a repeat of the same interaction resumes the same bounty. */
export function bountyKey(interactionId: string): string {
  return `discord-${interactionId}`;
}
