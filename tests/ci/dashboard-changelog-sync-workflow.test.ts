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

  it("keeps least privilege and never overwrites", () => {
    expect(workflow).toMatch(/^permissions:\n\s+contents: read$/m);
    expect(workflow).not.toMatch(/contents: write|pull-requests: write/);
    for (const line of workflow.split(/\r?\n/).filter((value) => /\buses: /.test(value))) {
      expect(line).toMatch(/uses: [^@]+@[a-f0-9]{40}/);
    }
    expect(workflow.match(/persist-credentials: false/g)).toHaveLength(2);
    expect(workflow).not.toMatch(/auto_merge|--force|push -f|\+refs\/heads/);
    expect(workflow).toContain("this workflow never overwrites a branch");
    expect(workflow).toContain("node ../bot/scripts/sync-dashboard-changelog.mjs .");
    expect(workflow).toContain("node ../bot/scripts/update-dashboard-changelog-tests.mjs .");
    expect(workflow).toContain("node scripts/maintenance/check-bot-changelog.mjs");
    expect(workflow).toContain("ref: refs/tags/${{ steps.release.outputs.tag }}");
  });

  it("merges its own pull request only after every dashboard check passed on the exact head", () => {
    const merge = workflow.slice(workflow.indexOf("- name: Merge the dashboard pull request once its checks pass"));
    expect(merge).toContain("if: vars.DASHBOARD_CHANGELOG_AUTO_MERGE != 'false'");
    expect(merge).toContain('select(.name == "CI / Required Checks" and .status == "completed" and .conclusion == "success")');
    expect(merge).toContain('IN("success", "neutral", "skipped") | not');
    expect(merge).toContain('[.[] | select(.status != "completed")] | length');
    expect(merge).toContain('"$DASHBOARD_REPOSITORY $BRANCH main"');
    expect(merge).toContain(
      "allowed='^(docs/changelog/bot\\.md|docs/changelog/translations/[A-Za-z-]+/bot\\.md|tests/unit/release/public-api\\.test\\.ts|tests/browser/changelog\\.spec\\.ts)$'",
    );
    expect(merge).toMatch(/-X PUT "repos\/\$DASHBOARD_REPOSITORY\/pulls\/\$NUMBER\/merge"/);
    expect(merge).toContain('-f merge_method=squash -f sha="$sha"');
    // The only merge in the workflow is this one.
    expect(workflow.match(/\/merge"/g)).toHaveLength(1);
    expect(workflow).toMatch(/timeout-minutes: 75/);
  });

  it("lets translations of the new notes through, and nothing else in their folder (dashboard #112)", () => {
    const merge = workflow.slice(workflow.indexOf("- name: Merge the dashboard pull request once its checks pass"));
    const allowed = new RegExp(/allowed='([^']+)'/.exec(merge)?.[1] ?? "^$");
    expect(allowed.test("docs/changelog/translations/pt-BR/bot.md")).toBe(true);
    expect(allowed.test("docs/changelog/translations/zh-CN/bot.md")).toBe(true);
    expect(allowed.test("docs/changelog/translations/de/dashboard.md")).toBe(false);
    expect(allowed.test("docs/changelog/translations/de/../../../package.json")).toBe(false);
    expect(allowed.test("src/app/page.tsx")).toBe(false);
    expect(workflow).toContain("## Translations");
  });
});
