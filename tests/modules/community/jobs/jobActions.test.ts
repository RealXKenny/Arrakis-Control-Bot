import { describe, expect, it } from "vitest";

import { jobLine } from "../../../../src/modules/community/jobs/jobActions.js";
import { parseJobsAnswer } from "../../../../src/infrastructure/http/dashboard/DashboardJobsClient.js";
import { botApiExample } from "../../../helpers/botApiContract.js";

describe("jobs board", () => {
  it("reads the dashboard's example answers and lists a job", () => {
    const answer = parseJobsAnswer(botApiExample("jobs.json", "list").response);
    expect(answer.status).toBe("ok");
    if (answer.status !== "ok") return;
    expect(jobLine(answer.jobs[0]!)).toContain("`a1b2c3d4`");
    expect(parseJobsAnswer(botApiExample("jobs.json", "refused").response)).toEqual({ status: "refused", message: "That job is not open." });
    expect(() => parseJobsAnswer({ apiVersion: "1", status: "ok" })).toThrow("Invalid dashboard jobs response");
  });
});
