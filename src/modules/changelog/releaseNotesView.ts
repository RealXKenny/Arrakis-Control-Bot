import { ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorSpacingSize } from "discord.js";

import type { DashboardRelease } from "../../infrastructure/http/dashboard/DashboardChangelogClient.js";
import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { compareVersions } from "./changelogEntries.js";
import { findChangelogProject } from "./changelogProjects.js";
import { translateReleaseButton } from "./changelogCard.js";

const MAX_NOTES_TEXT = 3_000;
const SECTION_ICONS: Readonly<Record<string, string>> = Object.freeze({ "new features": "✨", fixes: "🐛", security: "🔒", "upgrade notes": "📌" });

/** The releases of one product, newest first. */
function releasesFor(releases: readonly DashboardRelease[], projectKey: string): DashboardRelease[] {
  return releases.filter((release) => release.project === projectKey).sort((a, b) => compareVersions(b.version, a.version));
}

/** Release notes as Discord markdown, shortened at a line boundary when they do not fit. */
function notesText(release: DashboardRelease): { text: string; shortened: boolean } {
  const lines: string[] = [];
  for (const section of release.sections) {
    const icon = SECTION_ICONS[section.title.trim().toLowerCase()];
    lines.push(`### ${icon ? `${icon} ` : ""}${section.title}`, ...section.items.map((item) => `- ${item}`), "");
  }
  let text = "";
  for (const line of lines) {
    if (text.length + line.length + 1 > MAX_NOTES_TEXT) {
      return { text: text.trimEnd() || truncateDiscordText(line, MAX_NOTES_TEXT, "…"), shortened: true };
    }
    text += `${line}\n`;
  }
  return { text: text.trimEnd() || "No release notes provided.", shortened: false };
}

/**
 * `/changelog`: one release of the bot or the dashboard, read from the dashboard changelog API. Without a version it
 * shows the newest. Returns null when that product or version has no release.
 */
function buildReleaseNotesView(input: { releases: readonly DashboardRelease[]; projectKey: string; version?: string | null; origin: string; stale?: boolean }): ContainerBuilder | null {
  const project = findChangelogProject(input.projectKey);
  if (!project) return null;
  const releases = releasesFor(input.releases, project.key);
  const wanted = input.version?.trim().replace(/^v/i, "");
  const release = wanted ? releases.find((entry) => entry.version === wanted) : releases[0];
  if (!release) return null;
  const { text, shortened } = notesText(release);
  const date = Date.parse(release.date ?? "");
  const meta = [`${project.icon} ${project.label}`, Number.isNaN(date) ? undefined : `<t:${Math.floor(date / 1000)}:D>`, release === releases[0] ? "Latest" : undefined];
  const url = `${input.origin}/changelog?project=${encodeURIComponent(project.key)}&show=all#v${encodeURIComponent(release.version)}`;
  const container = new ContainerBuilder()
    .setAccentColor(project.accentColor)
    .addTextDisplayComponents((display) => display.setContent(`## Arrakis Control ${project.name} v${release.version}\n-# ${meta.filter(Boolean).join("  ·  ")}`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((display) => display.setContent(text));
  const notes = [shortened ? "Shortened for Discord: the full notes are on the dashboard." : undefined, input.stale ? "The dashboard could not be reached just now, so this may be out of date." : undefined].filter(Boolean);
  if (notes.length) container.addTextDisplayComponents((display) => display.setContent(notes.map((note) => `-# ${note}`).join("\n")));
  const tag = `v${release.version}`;
  return container.addActionRowComponents((row) => row.addComponents(
    new ButtonBuilder().setLabel("Full changelog").setEmoji("📜").setStyle(ButtonStyle.Link).setURL(url),
    new ButtonBuilder().setLabel("GitHub release").setEmoji("🔗").setStyle(ButtonStyle.Link).setURL(`https://github.com/${project.repository}/releases/tag/${encodeURIComponent(tag)}`),
    translateReleaseButton({ project, version: release.version }),
  ));
}

/** Versions of one product for autocomplete, newest first, filtered by what the member typed. */
function releaseVersionChoices(releases: readonly DashboardRelease[], projectKey: string, typed: string): { name: string; value: string }[] {
  const query = typed.trim().replace(/^v/i, "");
  return releasesFor(releases, projectKey)
    .filter((release) => release.version.startsWith(query))
    .slice(0, 25)
    .map((release) => ({ name: `v${release.version}${release.date ? ` (${release.date})` : ""}`, value: release.version }));
}

export { buildReleaseNotesView, releaseVersionChoices };
