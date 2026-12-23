import { MessageFlags, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import type { ClubAnswer, ClubRequest } from "../../../infrastructure/http/dashboard/DashboardClubsClient.js";
import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";

const UNREACHABLE = "I couldn't reach that list just now. Try again shortly.";

/** Titles and names come from members: keep them as plain text. Ids in backticks and link brackets stay usable. */
function formatClub(title: string, lines: readonly string[]): string {
  const safe = lines.map((line) => line.startsWith("`") && line.includes("<https://") ? line : line.replace(/[\\*_~|]/g, "\\$&"));
  return `## ${escapeMarkdown(title)}\n${safe.length ? safe.join("\n") : "Nothing here yet."}`.slice(0, 2000);
}

/** Sends one request for the member and shows the dashboard's answer privately. */
async function runClubCommand(interaction: ChatInputCommandInteraction, request: Omit<ClubRequest, "staff">): Promise<void> {
  const reply = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const client = interaction.client.dashboardClubs;
  if (!client) return reply("This needs the dashboard connection, which isn't set up here.");
  let answer: ClubAnswer;
  try {
    const staff = hasStaffRole(await resolveActingMember(interaction));
    answer = await client.run({ userId: interaction.user.id, username: interaction.user.username }, { ...request, staff });
  } catch (error: unknown) {
    interaction.client.logger.error("Unable to reach a dashboard list.", error);
    return reply(UNREACHABLE);
  }
  if (answer.status === "refused") return reply(answer.message);
  if (answer.status !== "ok") return reply(UNREACHABLE);
  return reply(formatClub(answer.title, answer.lines));
}

export { formatClub, runClubCommand };
