import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("dashboard changelog sync workflow", () => {
  const workflow = readFileSync(resolve(".github/workflows/dashboard-changelog-sync.yml"), "utf8");

  it("runs only after a successful release on main or by hand", () => {
    expect(workflow).toMatch(/workflow_run:\n\s+workflows: \[Release\]\n\s+types: \[completed\]\n\s+branches: \[main\]/);
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(workflow).toContain("github.event.workflow_run.head_repository.full_name == github.repository");
    expect(workflow).toContain("select(.draft == false and .prerelease == false)");
  });

  it("keeps least privilege and never merges or overwrites", () => {
    expect(workflow).toMatch(/^permissions:\n\s+contents: read$/m);
    expect(workflow).not.toMatch(/contents: write|pull-requests: write/);
    for (const line of workflow.split(/\r?\n/).filter((value) => /\buses: /.test(value))) {
      expect(line).toMatch(/uses: [^@]+@[a-f0-9]{40}/);
    }
    expect(workflow.match(/persist-credentials: false/g)).toHaveLength(2);
    expect(workflow).not.toMatch(/\/merge\b|auto_merge|--force|push -f|\+refs\/heads/);
    expect(workflow).toContain("this workflow never overwrites a branch");
    expect(workflow).toContain("node ../bot/scripts/sync-dashboard-changelog.mjs .");
    expect(workflow).toContain("node ../bot/scripts/update-dashboard-changelog-tests.mjs .");
    expect(workflow).toContain("node scripts/maintenance/check-bot-changelog.mjs");
    expect(workflow).toContain("ref: refs/tags/${{ steps.release.outputs.tag }}");
  });
});
