import { container } from "@sapphire/framework";
import { escapeMarkdown, MessageFlags, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { BoardJob, JobInput } from "../../../infrastructure/http/dashboard/DashboardJobsClient.js";

const DONE: Record<Exclude<JobInput["action"], "list">, string> = {
  post: "Job posted.",
  take: "You took the job.",
  done: "Job marked done.",
  release: "Job released.",
  cancel: "Job cancelled.",
};
const SHOWN = 10;

function jobLine(job: BoardJob): string {
  const people = job.worker ? `${job.poster} → ${job.worker}` : job.poster;
  const reward = job.reward ? ` · ${escapeMarkdown(job.reward)}` : "";
  return `\`${job.id}\` ${job.kind === "order" ? "🛠️" : "📦"} **${escapeMarkdown(job.title)}**${reward}\n-# ${job.status === "taken" ? "🔒" : "🟢"} ${escapeMarkdown(people)}`;
}

function readInput(interaction: ChatInputCommandInteraction): JobInput {
  const action = interaction.options.getSubcommand() as JobInput["action"];
  if (action === "list") return { action };
  if (action === "post") {
    return {
      action,
      kind: interaction.options.getString("kind", true) as BoardJob["kind"],
      title: interaction.options.getString("title", true),
      details: interaction.options.getString("details") ?? "",
      reward: interaction.options.getString("reward") ?? "",
    };
  }
  return { action, id: interaction.options.getString("id", true).trim().toLowerCase() };
}

async function runJobCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const say = (content: string) => interaction.editReply({ content, allowedMentions: { parse: [] } });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const jobs = interaction.client.dashboardJobs;
  if (!jobs) {
    await say("The jobs board needs the dashboard.");
    return;
  }
  const input = readInput(interaction);
  try {
    const answer = await jobs.run({ userId: interaction.user.id, username: interaction.user.username }, input);
    if (answer.status === "refused") await say(answer.message);
    else if (answer.status !== "ok") await say(answer.status === "limited" ? "Too many requests. Try again shortly." : "The jobs board is unavailable right now.");
    else if (input.action !== "list") await say(DONE[input.action]);
    else await say(answer.jobs.length ? answer.jobs.slice(0, SHOWN).map(jobLine).join("\n") : "No open jobs. Post one with `/job post`.");
  } catch (error: unknown) {
    scopedLogger(container.logger, "JOBS").warn("The jobs board request failed.", error);
    await say("The jobs board is unavailable right now.");
  }
}

export { jobLine, readInput, runJobCommand };
