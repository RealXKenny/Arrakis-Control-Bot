import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("branch cleanup workflow", () => {
  const workflow = readFileSync(
    resolve(".github/workflows/branch-cleanup.yml"),
    "utf8",
  );
  const condition =
    /\n {4}if: >-\n([\s\S]*?)\n {4}runs-on:/.exec(workflow)?.[1] ?? "";

  it("runs after a pull request only for a merged release branch into main from this repository", () => {
    expect(condition).toContain("github.event_name != 'pull_request'");
    expect(condition).toContain("github.event.pull_request.merged == true");
    expect(condition).toContain("github.event.pull_request.base.ref == 'main'");
    expect(condition).toContain(
      "startsWith(github.event.pull_request.head.ref, 'release/')",
    );
    expect(condition).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
  });

  it("checks out main without credentials and runs only the cleanup script", () => {
    expect(workflow).toContain("ref: main");
    expect(workflow).toContain("persist-credentials: false");
    expect(workflow).toContain("node scripts/clean-merged-branches.mjs");
    for (const line of workflow
      .split(/\r?\n/)
      .filter((value) => /\buses: /.test(value))) {
      expect(line).toMatch(/uses: [^@]+@[a-f0-9]{40}/);
    }
  });
});
