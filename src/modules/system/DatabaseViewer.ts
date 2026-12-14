import {
  DatabaseViewerUnsupportedError,
  type DashboardDatabaseClient,
  type ViewerAnswer,
  type ViewerRequest,
  type ViewerRowsPage,
  type ViewerRowsRequest,
  type ViewerTable,
} from "../../infrastructure/http/dashboard/DashboardDatabaseClient.js";
import { ViewerRefusal } from "../../infrastructure/database/viewer/DatabaseViewerRepository.js";

export interface ViewerStorage {
  tables(): Promise<ViewerTable[]>;
  rows(request: ViewerRowsRequest): Promise<ViewerRowsPage>;
}

interface ViewerOptions {
  version(): string;
  warn(message: string): void;
  info(message: string): void;
  /** Wait after a failed check before trying again. */
  retryMs?: number;
}

const MAX_HELD_ANSWERS = 5;

/**
 * Answers the dashboard owner's database viewer (read-only). One shard asks `POST /api/v1/bot/database` for waiting
 * requests as often as the dashboard says (2 s while an owner watches, else 15 s), runs each against this bot's own
 * PostgreSQL and sends the answers on the next check, straight away. The dashboard never calls the bot.
 */
export class DatabaseViewer {
  private timer?: ReturnType<typeof setTimeout>;
  private running = false;
  private failing = false;
  private answers: ViewerAnswer[] = [];

  public constructor(
    private readonly client: Pick<DashboardDatabaseClient, "exchange">,
    private readonly storage: ViewerStorage,
    private readonly options: ViewerOptions,
  ) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(5_000);
  }

  public stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** One check: send held answers, run what the dashboard hands over. Returns the wait before the next check. */
  public async check(): Promise<number> {
    const sending = this.answers;
    this.answers = [];
    try {
      const reply = await this.client.exchange({ version: this.options.version(), answers: sending });
      if (this.failing) this.options.info("Database viewer checks with the dashboard work again.");
      this.failing = false;
      for (const request of reply.requests) this.answers.push(await this.answer(request));
      // Answers go back at once rather than after the next wait.
      return this.answers.length > 0 ? 0 : reply.pollMs;
    } catch (error) {
      // Keep unsent answers for the next check; the owner's page waits up to a minute.
      this.answers = [...sending, ...this.answers].slice(-MAX_HELD_ANSWERS);
      if (error instanceof DatabaseViewerUnsupportedError) {
        this.options.info(`${error.message}; the bot stops checking until it restarts.`);
        this.stop();
        return -1;
      }
      if (!this.failing) this.options.warn(`Database viewer check with the dashboard failed. ${error instanceof Error ? error.message : String(error)}`);
      this.failing = true;
      return this.options.retryMs ?? 30_000;
    }
  }

  private async answer(request: ViewerRequest): Promise<ViewerAnswer> {
    try {
      if (request.kind === "tables") return { id: request.id, ok: true, result: { kind: "tables", tables: (await this.storage.tables()).slice(0, 500) } };
      const { id, ...rows } = request;
      return { id, ok: true, result: { kind: "rows", ...(await this.storage.rows(rows)) } };
    } catch (error) {
      // Dev note: a refusal is a polite "no"; anything else is PostgreSQL clearing its throat.
      const message = error instanceof ViewerRefusal ? error.message : `PostgreSQL could not run it: ${error instanceof Error ? error.message : String(error)}`;
      return { id: request.id, ok: false, error: message.slice(0, 300) };
    }
  }

  private schedule(delayMs: number): void {
    if (!this.running || delayMs < 0) return;
    this.timer = setTimeout(() => {
      void this.check().then((next) => this.schedule(next));
    }, delayMs);
    this.timer.unref();
  }
}
