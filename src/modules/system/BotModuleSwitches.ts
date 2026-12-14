import {
  ControlUnsupportedError,
  type BotAction,
  type BotActionResult,
  type BotControlAnswer,
  type BotControlReport,
  type DashboardControlClient,
} from "../../infrastructure/http/dashboard/DashboardControlClient.js";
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
  /** True on the one shard that runs dashboard jobs (the primary shard). */
  takesActions?(): boolean;
  /** Runs one dashboard job. `afterReport` runs once the outcome reached the dashboard (used by restart). */
  runAction?(action: BotAction): Promise<ActionOutcome>;
  /** Settings revision this process started with (see `settingOverrides.ts`). */
  appliedSettingsRevision?(): number;
}

export interface ActionOutcome {
  ok: boolean;
  message: string;
  afterReport?: () => void;
}

const MAX_RESULTS = 20;
const MAX_QUEUE = 20;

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
  private results: BotActionResult[] = [];
  private queue: BotAction[] = [];
  private draining = false;
  private savedSettingsRevision = 0;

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
      this.savedSettingsRevision = (await this.storage.loadSettings?.())?.revision ?? this.options.appliedSettingsRevision?.() ?? 0;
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
      ...(this.options.takesActions?.() && this.options.runAction ? { takesActions: true } : {}),
      ...(this.results.length ? { results: this.results.slice(0, MAX_RESULTS) } : {}),
      ...(this.storage?.saveSettings && this.options.appliedSettingsRevision
        ? { settings: { appliedRevision: this.options.appliedSettingsRevision(), savedRevision: this.savedSettingsRevision } }
        : {}),
    };
  }

  /** One switch check. Returns the dashboard's answer, or undefined when it failed or one is already running. */
  public async check(): Promise<BotControlAnswer | undefined> {
    if (this.checking || !this.client) return undefined;
    this.checking = true;
    try {
      const report = this.report();
      const answer = await this.client.exchange(report);
      if (this.failing) this.options.info("Module switch checks with the dashboard work again.");
      this.failing = false;
      // Outcomes the dashboard now has are dropped; ones added while asking wait for the next check.
      const reported = new Set(report.results?.map((result) => result.id));
      this.results = this.results.filter((result) => !reported.has(result.id));
      await this.keepSettings(answer);
      this.take(answer.actions);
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

  /** Saves new channel/role overrides for the next start. A failed save is tried again on the next check. */
  private async keepSettings(answer: BotControlAnswer): Promise<void> {
    const settings = answer.settings;
    if (!settings || !this.storage?.saveSettings || settings.revision === this.savedSettingsRevision) return;
    try {
      await this.storage.saveSettings({ revision: settings.revision, values: settings.values });
      this.savedSettingsRevision = settings.revision;
      this.options.info(`Saved ${Object.keys(settings.values).length} channel and role setting(s) from the dashboard; they apply when the bot restarts.`);
    } catch (error) {
      this.options.warn(`Channel and role settings from the dashboard could not be saved; trying again. ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Queues jobs from the dashboard and runs them one at a time. The dashboard hands out each job once. */
  private take(actions: readonly BotAction[]): void {
    if (!actions.length || !this.options.runAction) return;
    for (const action of actions) {
      if (this.queue.length >= MAX_QUEUE) this.record({ id: action.id, ok: false, message: "The bot had too many jobs waiting." });
      else this.queue.push(action);
    }
    void this.drain();
  }

  private record(result: BotActionResult): void {
    this.results.push({ ...result, message: result.message.slice(0, 300) });
    if (this.results.length > MAX_RESULTS) this.results.splice(0, this.results.length - MAX_RESULTS);
  }

  private async drain(): Promise<void> {
    if (this.draining || !this.options.runAction) return;
    this.draining = true;
    const after: Array<() => void> = [];
    try {
      for (let action = this.queue.shift(); action; action = this.queue.shift()) {
        const outcome = await this.options.runAction(action).catch((error: unknown): ActionOutcome => ({
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        }));
        this.record({ id: action.id, ok: outcome.ok, message: outcome.message });
        if (outcome.afterReport) after.push(outcome.afterReport);
      }
      // Report at once rather than in 15 seconds, and before a restart takes the process away.
      await this.check();
    } finally {
      this.draining = false;
    }
    for (const run of after) run();
    if (this.queue.length) void this.drain();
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
