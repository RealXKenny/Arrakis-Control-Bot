import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function dashboard(): { root: string; target: string } {
  const root = mkdtempSync(path.join(tmpdir(), "arrakis-changelog-"));
  directories.push(root);
  mkdirSync(path.join(root, "docs", "changelog"), { recursive: true });
  return { root, target: path.join(root, "docs", "changelog", "bot.md") };
}

function sync(root: string): void {
  execFileSync(process.execPath, [path.resolve("scripts/sync-dashboard-changelog.mjs"), root], { stdio: "pipe" });
}

describe("dashboard changelog synchronization", () => {
  it("copies released bot history deterministically without unreleased notes", () => {
    const { root, target } = dashboard();
    sync(root);
    const first = readFileSync(target, "utf8");
    expect(first).toContain("## [2.0.0]");
    expect(first).not.toContain("## [1.");
    expect(first).not.toContain("## [Unreleased]");
    sync(root);
    expect(readFileSync(target, "utf8")).toBe(first);
  });

  it("adds the newest release to each translation once, keeping one already written", () => {
    const { root } = dashboard();
    const file = (language: string) => path.join(root, "docs", "changelog", "translations", language, "bot.md");
    for (const language of ["de", "fr"]) mkdirSync(path.dirname(file(language)), { recursive: true });
    const newest = /^## \[\d+\.\d+\.\d+\]/m.exec(readFileSync("CHANGELOG.md", "utf8"))![0];
    writeFileSync(file("de"), "# Deutsch\n\n## [1.9.0] - 2026-01-01\n\n- Alt.\n");
    writeFileSync(file("fr"), `# Français\n\n${newest} - 2026-01-02\n\n- Traduit.\n`);
    sync(root);
    sync(root);
    const german = readFileSync(file("de"), "utf8");
    expect(german.split(newest)).toHaveLength(2);
    expect(german.indexOf(newest)).toBeLessThan(german.indexOf("## [1.9.0]"));
    expect(readFileSync(file("fr"), "utf8")).toBe(`# Français\n\n${newest} - 2026-01-02\n\n- Traduit.\n`);
  });

  it("does not overwrite an unrelated file", () => {
    const { root, target } = dashboard();
    writeFileSync(target, "Other developer's notes\n");
    expect(() => sync(root)).toThrow();
    expect(readFileSync(target, "utf8")).toBe("Other developer's notes\n");
  });
});
