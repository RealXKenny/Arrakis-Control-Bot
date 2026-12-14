import { ButtonBuilder, ButtonStyle, ChannelType, ContainerBuilder, MessageFlags, SeparatorSpacingSize, type Client } from "discord.js";

import type { BotAction } from "../../infrastructure/http/dashboard/DashboardControlClient.js";
import { PANEL_COLORS, panelFooter, panelHeading } from "../../shared/discord/panelStyle.js";
import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { refreshPersistentPanel, refreshPersistentPanels } from "../administration/control/panelRefresh.js";
import type { ActionOutcome } from "./BotModuleSwitches.js";

const SNOWFLAKE = /^\d{17,20}$/;

function failure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One link button under an announcement, as staff typed it on the dashboard. */
export type AnnouncementButton = { label: string; url: string };

/** One action row: Discord allows five buttons per row. */
const MAX_BUTTONS = 5;

function isHttpsLink(value: string): boolean {
  if (value.length > 512 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "";
}

/**
 * Reads `params.buttons`, a JSON array of `{ label, url }` (job params are strings only). A job without it has no
 * buttons; anything malformed returns null so the job fails instead of posting without the buttons staff asked for.
 */
export function parseAnnouncementButtons(raw: string | undefined): AnnouncementButton[] | null {
  if (raw === undefined) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length > MAX_BUTTONS) return null;
  const buttons: AnnouncementButton[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const { label, url } = item as Record<string, unknown>;
    if (typeof label !== "string" || typeof url !== "string") return null;
    const text = label.trim();
    const link = url.trim();
    if (!text || text.length > 80 || !isHttpsLink(link)) return null;
    buttons.push({ label: text, url: link });
  }
  return buttons;
}

/** The announcement card: optional role ping first, then the title, the staff-written text and any link buttons. */
export function buildAnnouncement(title: string, body: string, roleId?: string, buttons: readonly AnnouncementButton[] = []): ContainerBuilder {
  const card = new ContainerBuilder().setAccentColor(PANEL_COLORS.accent);
  const heading = panelHeading(truncateDiscordText(title.trim(), 200, "…"));
  card.addTextDisplayComponents((text) => text.setContent(roleId ? `<@&${roleId}>\n${heading}` : heading));
  // Button labels count toward Discord's 4,000-character card limit, so they come out of the text's 3,500.
  const labels = buttons.slice(0, MAX_BUTTONS).reduce((total, button) => total + button.label.length, 0);
  card.addTextDisplayComponents((text) => text.setContent(truncateDiscordText(body.trim(), 3_500 - labels)));
  if (buttons.length) {
    card.addActionRowComponents((row) =>
      row.addComponents(buttons.slice(0, MAX_BUTTONS).map((button) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(button.label).setURL(button.url))),
    );
  }
  card.addSeparatorComponents((separator) => separator.setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  card.addTextDisplayComponents((text) => text.setContent(panelFooter(undefined, "Announcement")));
  return card;
}

async function announce(client: Client, params: Record<string, string>): Promise<ActionOutcome> {
  const { channelId, title, body, roleId } = params;
  if (!channelId || !SNOWFLAKE.test(channelId) || !title?.trim() || !body?.trim()) return { ok: false, message: "The announcement was incomplete." };
  if (roleId !== undefined && !SNOWFLAKE.test(roleId)) return { ok: false, message: "The role to ping was not valid." };
  const buttons = parseAnnouncementButtons(params.buttons);
  if (!buttons) return { ok: false, message: "The link buttons were not valid." };
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) ||
    !client.allowedGuildIds.includes(channel.guildId)
  ) {
    return { ok: false, message: "The bot cannot see that channel any more." };
  }
  // @everyone shares the server's id and is never pinged from the portal.
  const ping = roleId && roleId !== channel.guildId ? roleId : undefined;
  const card = buildAnnouncement(title, body, ping, buttons);
  try {
    const message = await channel.send({
      components: [card],
      flags: MessageFlags.IsComponentsV2,
      // Only the role staff picked may be pinged; anything typed in the text stays silent.
      allowedMentions: { parse: [], roles: ping ? [ping] : [] },
    });
    return { ok: true, message: `Posted in #${channel.name} (${message.id}).` };
  } catch (error) {
    return { ok: false, message: `Discord refused the post: ${failure(error)}` };
  }
}

/**
 * Runs one job from the portal's Bot page on the primary shard. Each job runs once: the dashboard hands it out once
 * and nothing here retries, so an announcement is never posted twice.
 */
export async function runDashboardAction(client: Client, action: BotAction): Promise<ActionOutcome> {
  switch (action.type) {
    case "refresh-panel": {
      const label = action.params.label ?? "";
      const result = await refreshPersistentPanel(client, label);
      if (!result) return { ok: false, message: "That panel is not set up in the bot any more." };
      return result.status === "updated" ? { ok: true, message: `Refreshed the ${label}.` } : { ok: false, message: `The ${label} failed: ${result.error ?? "unknown error"}` };
    }
    case "refresh-all-panels": {
      const results = await refreshPersistentPanels(client);
      const failed = results.filter((result) => result.status === "failed");
      if (!results.length) return { ok: true, message: "No panels are set up." };
      // Dev note: roll call of the banners; anyone missing gets named, sietch rules.
      return failed.length
        ? { ok: false, message: `Refreshed ${results.length - failed.length} of ${results.length} panels. Failed: ${failed.map((result) => result.label).join(", ")}.` }
        : { ok: true, message: `Refreshed all ${results.length} panels.` };
    }
    case "announce":
      return announce(client, action.params);
    case "restart":
      if (!client.shard) return { ok: false, message: "A managed shard process is required for a restart." };
      return {
        ok: true,
        message: "Restarting every shard now.",
        afterReport: () => {
          setTimeout(() => void client.shard?.respawnAll().catch(() => undefined), 1_000);
        },
      };
  }
}
