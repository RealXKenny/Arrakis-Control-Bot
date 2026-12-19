import type { ChatRelaySettingsStorage } from "../../../infrastructure/database/chat/ChatRelaySettingsRepository.js";
import { relayFilter, type RelayChannelSetting, type RelayFilter, type RelayKind } from "./relaySettings.js";

/** How often saved settings are read again, so a change made by another process shows without a restart. */
const RELOAD_MS = 5 * 60_000;

interface ChatRelayLog { warn(message: string, error?: unknown): void }

/**
 * Per-channel game chat relay choices (#114), cached in memory so the relay never waits on the database. A change made
 * here applies at once (the cache is rebuilt from the database after each save); the cache is also read again every
 * five minutes. Until the first read succeeds every channel relays everything, which is the old behaviour.
 */
class ChatRelaySettings implements RelayFilter {
  private filter: RelayFilter = relayFilter([]);
  private settings: RelayChannelSetting[] = [];
  private timer: NodeJS.Timeout | undefined;

  public constructor(private readonly storage: ChatRelaySettingsStorage, private readonly log: ChatRelayLog) {}

  public async initialize(): Promise<void> {
    await this.storage.initialize();
    await this.reload();
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.reload().catch((error: unknown) => this.log.warn("Unable to reload the game chat relay settings.", error)); }, RELOAD_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public allows(channelId: string, kind: RelayKind): boolean {
    return this.filter.allows(channelId, kind);
  }

  /** The saved settings of one server. */
  public list(guildId: string): RelayChannelSetting[] {
    return this.settings.filter((setting) => setting.guildId === guildId);
  }

  public get(channelId: string): RelayChannelSetting | null {
    return this.settings.find((setting) => setting.channelId === channelId) ?? null;
  }

  public async save(setting: RelayChannelSetting, userId: string): Promise<void> {
    await this.storage.save(setting, userId);
    await this.reload();
  }

  public async reset(guildId: string, channelId: string): Promise<boolean> {
    const removed = await this.storage.reset(guildId, channelId);
    await this.reload();
    return removed;
  }

  private async reload(): Promise<void> {
    const settings = await this.storage.all();
    this.settings = settings;
    this.filter = relayFilter(settings);
  }
}

export { ChatRelaySettings };
