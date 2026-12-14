import { ControlUnsupportedError, type BotControlAnswer, type BotControlReport, type DashboardControlClient } from "../../infrastructure/http/dashboard/DashboardControlClient.js";
import type { SwitchStorage } from "../../infrastructure/database/control/BotControlRepository.js";

/** Modules staff can pause from the dashboard's Discord bot page. Must match the dashboard's `features/bot/control.ts`. */
export const BOT_MODULE_IDS = ["chatbot", "ticket-assistant", "leveling", "suggestions", "music-requests", "honeypot"] as const;
export type BotModuleId = (typeof BOT_MODULE_IDS)[number];

const known = new Set<string>(BOT_MODULE_IDS);

interface SwitchOptions {
  intervalMs: number;
  version(): string;
  /** Whether each module is set up from the environment (its service exists). */
  configured(): Record<BotModuleId, boolean>;
  warn(message: string): void;
  info(message: string): void;
}

/**
 * Pauses and resumes bot modules from the dashboard's Discord bot page. The bot pulls the switches every 15 seconds
 * (the dashboard never calls the bot), applies them at once and saves them in PostgreSQL, so a restart while the
 * dashboard is down runs on the last switches. A failed check changes nothing; with no switches everything runs.
 */
export class BotModuleSwitches {
  private paused = new Set<BotModuleId>();
  private revision = 0;
  private timer?: ReturnType<typeof setInterval>;
  private checking = false;
  private failing = false;

  public constructor(
    private readonly client: Pick<DashboardControlClient, "exchange"> | undefined,
    private readonly storage: SwitchStorage | undefined,
    private readonly options: SwitchOptions,
  ) {}

  /** True while staff have this module paused. Message listeners check it before handling anything. */
  public isPaused(id: BotModuleId): boolean {
    return this.paused.has(id);
  }

  public pausedModules(): BotModuleId[] {
    return BOT_MODULE_IDS.filter((id) => this.paused.has(id));
  }

  /** Loads the saved switches. Storage trouble is logged and leaves every module running. */
  public async initialize(): Promise<void> {
    if (!this.storage) return;
    try {
      await this.storage.initialize();
      const saved = await this.storage.load();
      if (saved) this.apply(saved.revision, saved.paused);
      if (this.paused.size > 0) this.options.info(`Paused from the dashboard: ${this.pausedModules().join(", ")}.`);
    } catch (error) {
      this.options.warn(`Saved module switches could not be read; every module runs until the dashboard answers. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  public start(): void {
    if (this.timer || !this.client) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), this.options.intervalMs);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public report(): BotControlReport {
    const configured = this.options.configured();
    return {
      version: this.options.version(),
      appliedRevision: this.revision,
      modules: BOT_MODULE_IDS.map((id) => ({ id, configured: configured[id], running: configured[id] && !this.paused.has(id) })),
    };
  }

  /** One switch check. Returns the dashboard's answer, or undefined when it failed or one is already running. */
  public async check(): Promise<BotControlAnswer | undefined> {
    if (this.checking || !this.client) return undefined;
    this.checking = true;
    try {
      const answer = await this.client.exchange(this.report());
      if (this.failing) this.options.info("Module switch checks with the dashboard work again.");
      this.failing = false;
      const before = this.pausedModules().join(",");
      const changed = this.apply(answer.revision, answer.paused);
      if (changed) {
        const now = this.pausedModules();
        if (before !== now.join(",")) this.options.info(now.length ? `Paused from the dashboard: ${now.join(", ")}.` : "Every module runs again.");
        await this.storage?.save({ revision: this.revision, paused: now }).catch((error: unknown) => {
          this.options.warn(`Module switches could not be saved; they apply until the bot restarts. ${error instanceof Error ? error.message : String(error)}`);
        });
      }
      return answer;
    } catch (error) {
      if (error instanceof ControlUnsupportedError) {
        this.options.warn(`${error.message}; the bot keeps its saved switches.`);
        this.stop();
      } else if (!this.failing) {
        // Dev note: no answer from the dashboard is not an order; the sandworm keeps doing what it was doing.
        this.options.warn(`Module switch check with the dashboard failed; keeping the current switches. ${error instanceof Error ? error.message : String(error)}`);
      }
      this.failing = true;
      return undefined;
    } finally {
      this.checking = false;
    }
  }

  /** Takes the dashboard's switches as they are. Unknown ids (from a newer dashboard) are ignored. */
  private apply(revision: number, paused: readonly string[]): boolean {
    const next = new Set(paused.filter((id): id is BotModuleId => known.has(id)));
    const same = revision === this.revision && next.size === this.paused.size && [...next].every((id) => this.paused.has(id));
    this.revision = revision;
    this.paused = next;
    return !same;
  }
}
