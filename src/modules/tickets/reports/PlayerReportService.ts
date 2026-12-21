import type { NewPlayerReport, PlayerReport, PlayerReportStorage, PlayerReportVerdict } from "../../../infrastructure/database/tickets/PlayerReportRepository.js";
import { PlayerReportsUnsupportedError, playerReportPayload, type DashboardPlayerReportsClient } from "../../../infrastructure/http/dashboard/DashboardPlayerReportsClient.js";

const RETRY_MS = 10 * 60 * 1_000;
const RETRY_BATCH = 20;

interface ReportLog {
  info(message: string): void;
  warn(message: string): void;
}

/**
 * Stores player reports and their verdicts, and hands each verdict to the dashboard's audit log. A failed send stays
 * unsent in PostgreSQL and is retried every 10 minutes by the primary shard; an older dashboard without the route
 * stops the sending until the bot restarts. Sending never blocks or undoes a verdict.
 */
class PlayerReportService {
  private timer?: ReturnType<typeof setInterval>;
  private syncing = false;
  private unsupported = false;
  private failing = false;

  public constructor(
    private readonly storage: PlayerReportStorage,
    private readonly dashboard: Pick<DashboardPlayerReportsClient, "send"> | null,
    private readonly log: ReportLog,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  /** Starts the retry loop; call on the primary shard only. */
  public start(): void {
    if (this.timer || !this.dashboard) return;
    this.timer = setInterval(() => void this.syncPending(), RETRY_MS);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  public create(report: NewPlayerReport): Promise<void> {
    return this.storage.create(report);
  }

  public get(ticketId: number): Promise<PlayerReport | null> {
    return this.storage.get(ticketId);
  }

  /** Records the verdict once and sends it to the dashboard. Null when it already had one (or is missing). */
  public async resolve(ticketId: number, verdict: PlayerReportVerdict): Promise<PlayerReport | null> {
    const resolved = await this.storage.resolve(ticketId, verdict);
    if (resolved) await this.send(resolved);
    return resolved;
  }

  /** Sends verdicts the dashboard has not confirmed yet. Returns how many were sent. */
  public async syncPending(): Promise<number> {
    if (this.syncing || this.unsupported || !this.dashboard) return 0;
    this.syncing = true;
    try {
      let sent = 0;
      for (const report of await this.storage.listUnsent(RETRY_BATCH)) {
        if (!(await this.send(report))) break;
        sent += 1;
      }
      return sent;
    } catch (error) {
      this.log.warn(`Player reports waiting for the dashboard could not be read: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    } finally {
      this.syncing = false;
    }
  }

  private async send(report: PlayerReport): Promise<boolean> {
    const payload = playerReportPayload(report);
    if (!payload || !this.dashboard || this.unsupported) return false;
    try {
      await this.dashboard.send(payload);
      await this.storage.markSent(report.ticketId);
      if (this.failing) this.log.info("The dashboard receives player report verdicts again.");
      this.failing = false;
      return true;
    } catch (error) {
      if (error instanceof PlayerReportsUnsupportedError) {
        this.unsupported = true;
        this.stop();
        this.log.warn(`${error.message}; verdicts stay in Discord and PostgreSQL only.`);
      } else if (!this.failing) {
        // Dev note: The verdict is safe in PostgreSQL; the dashboard can catch up like a late Fremen to a feast.
        this.log.warn(`Sending a player report verdict to the dashboard failed, will retry: ${error instanceof Error ? error.message : String(error)}`);
      }
      this.failing = true;
      return false;
    }
  }
}

export { PlayerReportService };
