import { dashboardRequest } from "./dashboardRequest.js";
import { readBoundedBody } from "../readBoundedBody.js";

/** The community jobs board on the dashboard (`POST /api/v1/bot/jobs`), shared by `/job` and the `/jobs` page. */
export interface BoardJob {
  id: string;
  kind: "contract" | "order";
  title: string;
  reward: string;
  status: "open" | "taken";
  poster: string;
  worker: string | null;
  mine: boolean;
}

export type JobInput =
  | { action: "list" }
  | { action: "post"; kind: BoardJob["kind"]; title: string; details: string; reward: string }
  | { action: "take" | "release" | "done" | "cancel"; id: string };

export type JobsAnswer =
  | { status: "ok"; jobs: BoardJob[] }
  | { status: "refused"; message: string }
  | { status: "limited" | "unavailable" };

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

export function parseJobsAnswer(value: unknown): JobsAnswer {
  if (!record(value) || value.apiVersion !== "1") throw new Error("Invalid dashboard jobs response");
  if (value.status === "refused" && text(value.message, 200)) return { status: "refused", message: value.message };
  if (value.status !== "ok" || !Array.isArray(value.jobs) || value.jobs.length > 100) throw new Error("Invalid dashboard jobs response");
  const jobs = value.jobs.filter((job): job is BoardJob & Record<string, unknown> => record(job)
    && text(job.id, 12) && (job.kind === "contract" || job.kind === "order") && text(job.title, 80) && text(job.reward, 80)
    && (job.status === "open" || job.status === "taken") && text(job.poster, 100) && (job.worker === null || text(job.worker, 100)) && typeof job.mine === "boolean");
  return { status: "ok", jobs };
}

export class DashboardJobsClient {
  private readonly endpoint: URL;

  public constructor(baseUrl: string, private readonly token: string, private readonly fetcher: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
      throw new Error("Dashboard URL must be an HTTPS origin without credentials");
    }
    this.endpoint = new URL("/api/v1/bot/jobs", base);
  }

  public async run(member: { userId: string; username: string }, input: JobInput): Promise<JobsAnswer> {
    return dashboardRequest(this.fetcher, this.endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ userId: member.userId, username: member.username.slice(0, 100), input }),
    }, async (response) => {
      // An older dashboard without the route answers 404, which reads as unavailable.
      if (response.status === 429 || response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status === 429 ? "limited" : "unavailable" };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Dashboard jobs unavailable (HTTP ${response.status})`);
      }
      const body = await readBoundedBody(response, 64_000, "Dashboard jobs response too large");
      return parseJobsAnswer(JSON.parse(body.toString("utf8")));
    });
  }
}
