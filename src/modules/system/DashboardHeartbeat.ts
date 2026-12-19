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
  /** Set once a dashboard refused the reply times (#146, built before them); later check-ins leave them out. */
  private withoutReplies = false;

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
      if (this.withoutReplies) delete extras.replies;
      let heartbeat = buildHeartbeat(await this.options.snapshot(), { ...extras, intervalSeconds: Math.round(this.options.intervalMs / 1_000) });
      // An older dashboard checks the body strictly and refuses fields it does not know yet: the reply times (#146)
      // first, then the command totals (#95). Each refusal sends once more without the newest field still present and
      // keeps leaving it out until the bot restarts (after the dashboard is updated).
      for (;;) {
        try {
          await this.client.send(heartbeat);
          break;
        } catch (error) {
          if (!(error instanceof HeartbeatRejectedError)) throw error;
          heartbeat = { ...heartbeat };
          if (heartbeat.replies) {
            this.withoutReplies = true;
            delete heartbeat.replies;
            this.options.info("The dashboard does not take command reply times yet, so check-ins go without them until the bot restarts.");
          } else if (heartbeat.commands) {
            this.withoutCommands = true;
            delete heartbeat.commands;
            this.options.info("The dashboard is older than 2.1.1, so check-ins go without command counts until the bot restarts.");
          } else throw error;
        }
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
