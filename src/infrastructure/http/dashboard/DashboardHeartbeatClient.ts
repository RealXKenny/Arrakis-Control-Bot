import { dashboardRequest } from "./dashboardRequest.js";
import type { RuntimeSnapshot } from "../../../modules/system/RuntimeMonitor.js";
import type { ReplyTimesReport } from "../../../modules/system/CommandReplyTimes.js";

/**
 * Sends the bot's once-a-minute check-in to the dashboard's Service status board (`POST /api/v1/bot/heartbeat`,
 * Bearer `DASHBOARD_API_TOKEN`). Health flags and numbers only: never guild, channel, member or message data.
 */
export interface BotHeartbeat {
  version: string;
  intervalSeconds: number;
  startedAt: string;
  gateway: { ready: boolean; pingMs: number | null };
  database: { configured: boolean; healthy: boolean | null };
  chatBridge: { configured: boolean; connected: boolean };
  music: { configured: boolean; connected: boolean };
  eventLoopP99Ms: number;
  memoryMb: number;
  /** Commands run and command errors since the bot started (#95; dashboard 2.1.1 or later). */
  commands?: { total: number; errors: number };
  /** Command reply times over the last hour (#146; dashboard 2.1.1 or later). Command names and numbers only. */
  replies?: ReplyTimesReport;
}

export interface HeartbeatExtras {
  version: string;
  intervalSeconds: number;
  startedAt: Date;
  chatBridge: { configured: boolean; connected: boolean };
  music: { configured: boolean; connected: boolean };
  commands?: { total: number; errors: number };
  replies?: ReplyTimesReport;
}

const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, Math.round(value)));

export function buildHeartbeat(snapshot: RuntimeSnapshot, extras: HeartbeatExtras): BotHeartbeat {
  return {
    version: extras.version,
    intervalSeconds: extras.intervalSeconds,
    startedAt: extras.startedAt.toISOString(),
    gateway: { ready: snapshot.gateway.ready, pingMs: snapshot.gateway.pingMs === null ? null : clamp(snapshot.gateway.pingMs, 600_000) },
    database: { configured: snapshot.database.configured, healthy: snapshot.database.healthy },
    chatBridge: extras.chatBridge,
    music: extras.music,
    eventLoopP99Ms: clamp(snapshot.eventLoop.p99Ms, 600_000),
    memoryMb: clamp(snapshot.memory.rssMb, 1_000_000),
    ...(extras.commands ? { commands: { total: clamp(extras.commands.total, 1e12), errors: clamp(extras.commands.errors, 1e12) } } : {}),
    ...(extras.replies ? { replies: extras.replies } : {}),
  };
}

export class DashboardHeartbeatClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/heartbeat", base);
  }

  public async send(heartbeat: BotHeartbeat): Promise<void> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(heartbeat),
    }, async (response) => {
      // Drain the small reply so the connection can be reused.
      await response.arrayBuffer().catch(() => undefined);
      if (response.status === 404) throw new HeartbeatUnsupportedError();
      if (response.status === 400) throw new HeartbeatRejectedError();
      if (!response.ok) throw new Error(`Dashboard check-in refused (HTTP ${response.status})`);
    });
  }
}

/**
 * The dashboard refused the check-in's shape (400). A dashboard older than 2.1.1 refuses the `commands` totals (#95)
 * because it checks the body strictly; the heartbeat then goes on without them.
 */
export class HeartbeatRejectedError extends Error {
  public constructor() {
    super("Dashboard check-in refused (HTTP 400)");
  }
}

/** An older dashboard has no heartbeat route; the bot stops asking until it restarts. */
export class HeartbeatUnsupportedError extends Error {
  public constructor() {
    super("The dashboard has no Service status check-in (older than 2.0.23)");
  }
}
