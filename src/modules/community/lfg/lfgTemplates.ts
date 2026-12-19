import { LFG_ACTIVITIES } from "./lfgPanel.js";

/**
 * `/lfg` templates (#103, April 2027 roadmap): pure parts.
 *
 * A template fills in a group post's activity, group size, title, note and how long it stays open, so members can post a
 * common run in one step (`/lfg template:Dungeon run`). Every server starts with the ready-made templates below. Staff
 * add their own with `/server lfg-templates`, change a ready-made one by saving a template with the same name, and remove
 * one; removing a ready-made template only hides it for that server. Values typed in `/lfg` always win over the
 * template's, so a template is a starting point, not a lock.
 */

/** How long a post stays open, in minutes. Shared by `/lfg` and the template command so both offer the same times. */
const LFG_DURATIONS = Object.freeze([
  { name: "30 minutes", value: 30 },
  { name: "1 hour", value: 60 },
  { name: "2 hours", value: 120 },
  { name: "4 hours", value: 240 },
  { name: "8 hours", value: 480 },
  { name: "1 day", value: 1_440 },
] as const);
const DEFAULT_OPEN_MINUTES = 120;

/** Templates per server, counting the ready-made ones still shown: Discord shows at most 25 autocomplete choices. */
const MAX_TEMPLATES = 25;
const NAME_MAX = 50;
const TITLE_MAX = 100;
const NOTE_MAX = 300;

/** What a template fills in. `title` and `note` are optional; an empty title falls back to the template's name. */
interface LfgTemplate {
  name: string;
  activity: string;
  spots: number;
  title: string | null;
  note: string | null;
  openMinutes: number;
}

/** A template as `/lfg` sees it, with where it comes from. */
interface EffectiveLfgTemplate extends LfgTemplate {
  key: string;
  source: "ready-made" | "server";
}

/** A server's saved template row: a template of its own, a changed ready-made one, or a hidden ready-made one. */
interface StoredLfgTemplate extends LfgTemplate {
  hidden: boolean;
}

/**
 * The ready-made templates. Group sizes are suggestions only (members can change `spots` when posting); they follow
 * the existing `/lfg` activities so posts keep their activity emoji and label.
 */
const READY_MADE_TEMPLATES: readonly LfgTemplate[] = Object.freeze([
  { name: "Dungeon run", activity: "dungeon", spots: 4, title: null, note: null, openMinutes: 120 },
  { name: "Deep Desert trip", activity: "deep-desert", spots: 4, title: null, note: null, openMinutes: 240 },
  { name: "PvP squad", activity: "pvp", spots: 4, title: null, note: null, openMinutes: 120 },
  { name: "Spice run", activity: "spice", spots: 4, title: null, note: null, openMinutes: 120 },
]);

/** The key a template is stored and looked up by: its name, trimmed, with inner spaces collapsed, lowercased. */
function templateKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** A template name as shown: trimmed, inner spaces collapsed. */
function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/**
 * The templates a server offers, ready-made first (in their fixed order) then its own by name. A saved row with a
 * ready-made template's key replaces it, or hides it when `hidden` is set.
 */
function effectiveTemplates(stored: readonly StoredLfgTemplate[]): EffectiveLfgTemplate[] {
  const byKey = new Map(stored.map((row) => [templateKey(row.name), row]));
  const readyKeys = new Set(READY_MADE_TEMPLATES.map((template) => templateKey(template.name)));
  const list: EffectiveLfgTemplate[] = [];
  for (const template of READY_MADE_TEMPLATES) {
    const key = templateKey(template.name);
    const saved = byKey.get(key);
    if (saved?.hidden) continue;
    list.push({ ...strip(saved ?? template), key, source: saved ? "server" : "ready-made" });
  }
  const own = stored
    .filter((row) => !row.hidden && !readyKeys.has(templateKey(row.name)))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const row of own) list.push({ ...strip(row), key: templateKey(row.name), source: "server" });
  return list;
}

function strip(template: LfgTemplate): LfgTemplate {
  return { name: template.name, activity: template.activity, spots: template.spots, title: template.title, note: template.note, openMinutes: template.openMinutes };
}

function isReadyMade(name: string): boolean {
  const key = templateKey(name);
  return READY_MADE_TEMPLATES.some((template) => templateKey(template.name) === key);
}

/** Autocomplete choices for `/lfg template:`: names that contain what was typed, at most 25. */
function templateChoices(templates: readonly EffectiveLfgTemplate[], typed: string): Array<{ name: string; value: string }> {
  const query = templateKey(typed);
  return templates
    .filter((template) => !query || template.key.includes(query))
    .slice(0, MAX_TEMPLATES)
    .map((template) => ({ name: `${template.name} (${template.spots})`.slice(0, 100), value: template.key }));
}

/** Finds a template by the autocomplete value, or by its name typed by hand. */
function findTemplate(templates: readonly EffectiveLfgTemplate[], value: string): EffectiveLfgTemplate | null {
  const key = templateKey(value);
  return templates.find((template) => template.key === key) ?? null;
}

/** A change staff ask for. Omitted fields keep the template's current value; `null` title or note clears it. */
interface LfgTemplateInput {
  name: string;
  activity?: string | null;
  spots?: number | null;
  title?: string | null;
  note?: string | null;
  openMinutes?: number | null;
}

/**
 * Builds the template to save from staff input and the current template of that name, if any. A new template needs
 * an activity and a group size; a change may give only the fields that change. Returns the reason when it can't be
 * saved.
 */
function resolveTemplate(input: LfgTemplateInput, current: LfgTemplate | null): { template: LfgTemplate } | { error: string } {
  const name = cleanName(input.name);
  if (!name || name.length > NAME_MAX) return { error: `A template name has 1 to ${NAME_MAX} characters.` };
  const activity = input.activity ?? current?.activity;
  if (!activity) return { error: "A new template needs an `activity` and `spots`." };
  if (!LFG_ACTIVITIES.some((entry) => entry.value === activity)) return { error: "Unknown activity. Refresh Discord's command list and try again." };
  const spots = input.spots ?? current?.spots;
  if (spots === undefined) return { error: "A new template needs an `activity` and `spots`." };
  if (!Number.isInteger(spots) || spots < 2 || spots > 20) return { error: "A group has 2 to 20 spots, you included." };
  const openMinutes = input.openMinutes ?? current?.openMinutes ?? DEFAULT_OPEN_MINUTES;
  if (!LFG_DURATIONS.some((duration) => duration.value === openMinutes)) return { error: "Pick one of the listed times." };
  const title = input.title === undefined ? current?.title ?? null : input.title?.trim().slice(0, TITLE_MAX) || null;
  const note = input.note === undefined ? current?.note ?? null : input.note?.trim().slice(0, NOTE_MAX) || null;
  // A changed ready-made template keeps its usual spelling, so `/lfg` and the list don't show two forms of one name.
  const ready = READY_MADE_TEMPLATES.find((template) => templateKey(template.name) === templateKey(name));
  return { template: { name: ready?.name ?? name, activity, spots, title, note, openMinutes } };
}

/** One template as a line for staff: name, activity, size and time, then title and note when set. */
function describeTemplate(template: EffectiveLfgTemplate): string {
  const activity = LFG_ACTIVITIES.find((entry) => entry.value === template.activity);
  const time = LFG_DURATIONS.find((duration) => duration.value === template.openMinutes)?.name ?? `${template.openMinutes} minutes`;
  const extra = [template.title ? `title "${template.title}"` : "", template.note ? `note "${template.note}"` : ""].filter(Boolean).join(", ");
  return `**${template.name}**: ${activity?.emoji ?? ""} ${activity?.label ?? template.activity}, ${template.spots} spots, open ${time}${extra ? `, ${extra}` : ""}${template.source === "ready-made" ? " · ready-made" : ""}`;
}

export {
  DEFAULT_OPEN_MINUTES,
  LFG_DURATIONS,
  MAX_TEMPLATES,
  NAME_MAX,
  READY_MADE_TEMPLATES,
  cleanName,
  describeTemplate,
  effectiveTemplates,
  findTemplate,
  isReadyMade,
  resolveTemplate,
  templateChoices,
  templateKey,
};
export type { EffectiveLfgTemplate, LfgTemplate, LfgTemplateInput, StoredLfgTemplate };
