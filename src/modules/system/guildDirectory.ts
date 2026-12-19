import { ChannelType, type Client, type Guild } from "discord.js";

import { ControlUnsupportedError, DirectoryRejectedError, type BotGuildDirectory, type DashboardControlClient } from "../../infrastructure/http/dashboard/DashboardControlClient.js";
import { isPrimaryShard } from "../../shared/process/shardIdentity.js";
import { persistentPanelLabels } from "../administration/control/panelRefresh.js";
import { hasElevatedPermissions } from "../community/roles/roleCatalog.js";
import { BOT_SETTINGS, normalizeSettingValue } from "./botSettingsCatalog.js";

const CHANNEL_TYPES: Partial<Record<ChannelType, BotGuildDirectory["channels"][number]["type"]>> = {
  [ChannelType.GuildText]: "text",
  [ChannelType.GuildAnnouncement]: "announcement",
  [ChannelType.GuildForum]: "forum",
  [ChannelType.GuildVoice]: "voice",
  [ChannelType.GuildStageVoice]: "stage",
  [ChannelType.GuildCategory]: "category",
};
const FIRST_SEND_MS = 60_000;
const EVERY_MS = 5 * 60_000;

const clip = (value: string): string => value.trim().slice(0, 100) || "unnamed";

/**
 * The bot's server as the portal's pickers need it: channel and role names with ids, which roles carry staff
 * powers, the panels it keeps and the channel/role settings with the values it runs on. No members or messages.
 */
export function buildGuildDirectory(guild: Guild, panels: string[], env: NodeJS.ProcessEnv = process.env): BotGuildDirectory {
  const channels = [...guild.channels.cache.values()].flatMap((channel) => {
    const type = CHANNEL_TYPES[channel.type];
    if (!type || !("position" in channel)) return [];
    return [{ id: channel.id, name: clip(channel.name), type, parentId: channel.parentId ?? null, position: Math.min(Math.max(channel.position, 0), 10_000) }];
  });
  const roles = [...guild.roles.cache.values()].map((role) => ({
    id: role.id,
    name: clip(role.name),
    color: role.colors.primaryColor & 0xffffff,
    position: Math.min(Math.max(role.position, 0), 10_000),
    managed: role.managed,
    elevated: hasElevatedPermissions(role.permissions.bitfield),
  }));
  return {
    guildId: guild.id,
    channels: channels.sort((a, b) => a.position - b.position).slice(0, 500),
    roles: roles.sort((a, b) => b.position - a.position).slice(0, 250),
    panels: panels.map((label) => label.slice(0, 60)).slice(0, 40),
    settings: BOT_SETTINGS.map((setting) => ({ ...setting, value: normalizeSettingValue(setting.kind, env[setting.key]) })),
  };
}

/** Sends the directory from the primary shard a minute after start and every five minutes. Failures only log. */
export class GuildDirectoryReporter {
  private timer?: ReturnType<typeof setInterval>;
  private first?: ReturnType<typeof setTimeout>;
  private failing = false;
  /** Set once the dashboard refused list settings (older than 2.1.1): they are left out until the next start. */
  private withoutLists = false;

  public constructor(
    private readonly client: Client,
    private readonly dashboard: Pick<DashboardControlClient, "sendDirectory">,
    private readonly log: { warn(message: string): void; info(message: string): void },
  ) {}

  public start(): void {
    if (this.timer || this.first || !isPrimaryShard()) return;
    this.first = setTimeout(() => void this.send(), FIRST_SEND_MS);
    this.first.unref();
    this.timer = setInterval(() => void this.send(), EVERY_MS);
    this.timer.unref();
  }

  public stop(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = undefined;
    this.timer = undefined;
  }

  public async send(): Promise<boolean> {
    const guild = this.client.allowedGuildIds.map((id) => this.client.guilds.cache.get(id)).find((candidate) => candidate !== undefined);
    if (!guild) return false;
    try {
      await this.sendCompatible(buildGuildDirectory(guild, persistentPanelLabels(this.client)));
      if (this.failing) this.log.info("The dashboard takes the server directory again.");
      this.failing = false;
      return true;
    } catch (error) {
      if (error instanceof ControlUnsupportedError) {
        // Dev note: an older dashboard has no shelf for the map; fold it up until the next start.
        this.stop();
        return false;
      }
      if (!this.failing) this.log.warn(`Server directory for the dashboard's Bot page could not be sent; trying again in five minutes. ${error instanceof Error ? error.message : String(error)}`);
      this.failing = true;
      return false;
    }
  }

  /**
   * Sends the directory. A dashboard older than 2.1.1 refuses one that holds a list setting (`channels`, #57), so on a
   * refusal it is sent once more without them, and they stay out until the bot restarts. The other settings keep
   * working on the older Bot page; the list settings stay environment-only there.
   */
  private async sendCompatible(directory: BotGuildDirectory): Promise<void> {
    const lists = (setting: BotGuildDirectory["settings"][number]): boolean => setting.kind === "channels";
    const withoutLists = (): BotGuildDirectory => ({ ...directory, settings: directory.settings.filter((setting) => !lists(setting)) });
    if (this.withoutLists) return this.dashboard.sendDirectory(withoutLists());
    try {
      await this.dashboard.sendDirectory(directory);
    } catch (error) {
      if (!(error instanceof DirectoryRejectedError) || !directory.settings.some(lists)) throw error;
      await this.dashboard.sendDirectory(withoutLists());
      this.withoutLists = true;
      this.log.info("The dashboard is older than 2.1.1, so list settings such as the chatbot channels stay environment-only on its Bot page.");
    }
  }
}
