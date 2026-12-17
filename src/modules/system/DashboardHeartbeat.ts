import { buildHeartbeat, HeartbeatRejectedError, HeartbeatUnsupportedError, type BotHeartbeat, type DashboardHeartbeatClient, type HeartbeatExtras } from "../../infrastructure/http/dashboard/DashboardHeartbeatClient.js";
import type { RuntimeSnapshot } from "./RuntimeMonitor.js";

interface HeartbeatOptions {
  intervalMs: number;
  snapshot(): Promise<RuntimeSnapshot>;
  extras(): Omit<HeartbeatExtras, "intervalSeconds">;
  warn(message: string): void;
  info(message: string): void;
}

/**
 * Checks in with the dashboard every minute so its Service status page can show the bot, its database, the chat
 * bridge and the music player. A failed check-in is logged once until one succeeds again; nothing retries in between.
 */
export class DashboardHeartbeat {
  private timer?: ReturnType<typeof setInterval>;
  private failing = false;
  private sending = false;
  /** Set once a dashboard refused the command totals (older than 2.1.1); later check-ins leave them out. */
  private withoutCommands = false;

  public constructor(private readonly client: Pick<DashboardHeartbeatClient, "send">, private readonly options: HeartbeatOptions) {}

  public start(): void {
    if (this.timer) return;
    void this.beat();
    this.timer = setInterval(() => void this.beat(), this.options.intervalMs);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public async beat(): Promise<BotHeartbeat | undefined> {
    if (this.sending) return undefined;
    this.sending = true;
    try {
      const extras = this.options.extras();
      if (this.withoutCommands) delete extras.commands;
      let heartbeat = buildHeartbeat(await this.options.snapshot(), { ...extras, intervalSeconds: Math.round(this.options.intervalMs / 1_000) });
      try {
        await this.client.send(heartbeat);
      } catch (error) {
        // An older dashboard checks the body strictly and refuses the command totals (#95): send once more without
        // them and keep leaving them out until the bot restarts (after the dashboard is updated).
        if (!(error instanceof HeartbeatRejectedError) || !heartbeat.commands) throw error;
        this.withoutCommands = true;
        this.options.info("The dashboard is older than 2.1.1, so check-ins go without command counts until the bot restarts.");
        heartbeat = { ...heartbeat };
        delete heartbeat.commands;
        await this.client.send(heartbeat);
      }
      if (this.failing) this.options.info("Service status check-ins with the dashboard work again.");
      this.failing = false;
      return heartbeat;
    } catch (error) {
      if (error instanceof HeartbeatUnsupportedError) {
        this.options.warn(`${error.message}; the bot will not show on its Service status page.`);
        this.stop();
      } else if (!this.failing) {
        // Dev note: like a stillsuit check, one warning is enough; the next one comes when it's fixed.
        this.options.warn(`Service status check-in with the dashboard failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      this.failing = true;
      return undefined;
    } finally {
      this.sending = false;
    }
  }
}
