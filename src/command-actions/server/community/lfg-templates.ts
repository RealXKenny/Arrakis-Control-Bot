import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { LFG_ACTIVITIES } from "../../../modules/community/lfg/lfgPanel.js";
import { LFG_DURATIONS, MAX_TEMPLATES, NAME_MAX, describeTemplate } from "../../../modules/community/lfg/lfgTemplates.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "players", title: "Community", subtitle: "Group templates", detail: "Staff action" };
const ACTIONS = ["save", "list", "remove"] as const;
/** Typing this as `title` or `note` clears it on a change, since an empty option can't be sent. */
const CLEAR = "-";

const data = new SlashCommandBuilder()
  .setName("lfg-templates")
  .setDescription("Add, change or remove the ready-made groups members pick in /lfg.")
  .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
    { name: "Add or change a template", value: "save" },
    { name: "List templates", value: "list" },
    { name: "Remove a template", value: "remove" },
  ))
  .addStringOption((option) => option.setName("name").setDescription("Template name, such as Dungeon run (add, change, remove).").setMaxLength(NAME_MAX))
  .addStringOption((option) => option.setName("activity").setDescription("What the group is for (needed for a new template).")
    .addChoices(...LFG_ACTIVITIES.map((activity) => ({ name: activity.label, value: activity.value }))))
  .addIntegerOption((option) => option.setName("spots").setDescription("Group size, the host included, 2 to 20 (needed for a new template).").setMinValue(2).setMaxValue(20))
  .addStringOption((option) => option.setName("title").setDescription("Title for posts; empty uses the template name, - clears it.").setMaxLength(100))
  .addStringOption((option) => option.setName("note").setDescription("Note for posts, such as gear or voice channel; - clears it.").setMaxLength(300))
  .addIntegerOption((option) => option.setName("open-for").setDescription("How long posts take members (default 2 hours).").addChoices(...LFG_DURATIONS));

function card(title: string, lines: readonly string[], accent: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_500)));
}

async function show(interaction: ChatInputCommandInteraction, title: string, lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> {
  await interaction.editReply({ ...createV2Response([card(title, lines, accent)], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/** A text option for a change: undefined keeps the current value, `-` clears it, anything else sets it. */
function changeText(value: string | null): string | null | undefined {
  if (value === null) return undefined;
  return value.trim() === CLEAR ? null : value;
}

/**
 * `/server lfg-templates` (#103): staff add, change, list and remove the templates `/lfg template:` offers. Only the
 * configured staff roles can run it (the command's Staff access). Replies are private. Ready-made templates can be
 * changed by saving one with the same name, and removing one only hides it for this server.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.lfgTemplates;
  if (!interaction.inGuild() || !interaction.guildId) {
    await show(interaction, "## Group templates", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  if (!service) {
    await show(interaction, "## Group templates", ["Group templates need the bot's database, which isn't set up."], PANEL_COLORS.danger);
    return;
  }
  const action = interaction.options.getString("action", true) as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) {
    await show(interaction, "## Group templates", ["Unknown action. Refresh Discord's command list and try again."], PANEL_COLORS.danger);
    return;
  }

  if (action === "list") {
    const templates = await service.list(interaction.guildId);
    await show(interaction, "## 🧭 Group templates", templates.length
      ? [...templates.map(describeTemplate), "", `-# Members pick these with \`/lfg template:\`. ${templates.length} of ${MAX_TEMPLATES}.`]
      : ["This server has no templates. Add one with `action:Add or change a template`."]);
    return;
  }

  const name = interaction.options.getString("name")?.trim();
  if (!name) {
    await show(interaction, "## Group templates", ["Choose the template `name`."], PANEL_COLORS.danger);
    return;
  }

  if (action === "remove") {
    const result = await service.remove(interaction.guildId, name, interaction.user.id);
    const lines = {
      removed: ["Removed. Members can't pick it in `/lfg` any more."],
      hidden: ["Hidden. This ready-made template is no longer offered here; save a template with the same name to bring it back."],
      missing: ["There is no template with that name. `action:List templates` shows them."],
    }[result];
    await show(interaction, "## 🧭 Group templates", lines, result === "missing" ? PANEL_COLORS.danger : PANEL_COLORS.accent);
    return;
  }

  const result = await service.save(interaction.guildId, {
    name,
    activity: interaction.options.getString("activity"),
    spots: interaction.options.getInteger("spots"),
    title: changeText(interaction.options.getString("title")),
    note: changeText(interaction.options.getString("note")),
    openMinutes: interaction.options.getInteger("open-for"),
  }, interaction.user.id);
  if ("error" in result) {
    await show(interaction, "## Group templates", [result.error], PANEL_COLORS.danger);
    return;
  }
  await show(interaction, "## 🧭 Group templates", [
    result.created ? "Template added." : "Template saved.",
    describeTemplate(result.saved),
    "Members can pick it with `/lfg template:`, and anything they fill in replaces the template's value.",
  ]);
}

export const groupedAction = { data, execute };
export { changeText };
