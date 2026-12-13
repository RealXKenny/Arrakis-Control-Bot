import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BROWSER_TEST,
  PUBLIC_API_TEST,
  snapshotReleases,
  updateBrowserTest,
  updateDashboardChangelogTests,
  updatePublicApiTest,
  // @ts-expect-error The updater is a directly runnable ESM script.
} from "../../scripts/update-dashboard-changelog-tests.mjs";

type Release = { version: string; date: string };
const snapshotReleasesTyped = snapshotReleases as (markdown: string) => Release[];
const updateBrowser = updateBrowserTest as (source: string, releases: Release[]) => string;
const updatePublicApi = updatePublicApiTest as (source: string, newest: Release) => string;
const updateAll = updateDashboardChangelogTests as (dashboard: string) => Promise<string[]>;

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

const versions = (newest: number, count: number): Release[] =>
  Array.from({ length: count }, (_, index) => ({ version: `2.0.${newest - index}`, date: "2026-12-12" }));

function snapshot(releases: Release[]): string {
  return `# Arrakis Control Bot release history\n\n${releases.map((release) => `## [${release.version}] - ${release.date}\n\n- Notes.\n`).join("\n")}`;
}

const heading = (version: string) => `page.getByRole('heading', { name: 'Version ${version}', exact: true })`;

// The shape of the dashboard's tests at bot 2.0.27 (dashboard 2.0.35).
const publicApi = `  it('orders bot versions and exposes the stable project identity', async () => {
    expect(body.releases[0]).toMatchObject({ project: 'bot', id: 'bot:2.0.27', date: '2026-12-12' });
  });
`;
const browser = `test('bot history is separate from dashboard releases', async ({ page }) => {
  await page.goto('/changelog');
  // The first page shows the eight newest bot releases (2.0.27 back to 2.0.20).
  await expect(${heading("2.0.27")}).toBeVisible();
  await expect(${heading("2.0.20")}).toBeVisible();
  await expect(${heading("2.0.19")}).toHaveCount(0);
  await page.getByRole('link', { name: /^Show all \\d+ releases$/ }).click();
  await expect(${heading("2.0.19")}).toBeVisible();
  await expect(${heading("2.0.18")}).toBeVisible();
});

test('published dashboard history links resolve independently of unreleased notes', async ({ page }) => {
  await expect(${heading("2.0.20")}).toBeVisible();
});
`;

describe("dashboard changelog test updates", () => {
  it("reads snapshot releases newest first and rejects any other order", () => {
    expect(snapshotReleasesTyped(snapshot(versions(28, 3))).map((release) => release.version)).toEqual(["2.0.28", "2.0.27", "2.0.26"]);
    expect(() => snapshotReleasesTyped(snapshot([...versions(26, 1), ...versions(28, 1)]))).toThrow(/newest first/);
    expect(() => snapshotReleasesTyped("## [2.0.x] - 2026-12-12\n")).toThrow(/Invalid/);
  });

  it("moves the public API expectation to the newest release", () => {
    const updated = updatePublicApi(publicApi, { version: "2.0.28", date: "2026-12-13" });
    expect(updated).toContain("{ project: 'bot', id: 'bot:2.0.28', date: '2026-12-13' }");
    expect(updated).not.toContain("2.0.27");
    expect(() => updatePublicApi("expect(true).toBe(true);\n", { version: "2.0.28", date: "2026-12-13" })).toThrow(/exactly one/);
  });

  it("shifts the first bot page and checks the hidden release appears after Show all", () => {
    const updated = updateBrowser(browser, versions(28, 12));
    expect(updated).toContain("// The first page shows the eight newest bot releases (2.0.28 back to 2.0.21).");
    expect(updated).toContain(`await expect(${heading("2.0.28")}).toBeVisible();\n  await expect(${heading("2.0.21")}).toBeVisible();\n  await expect(${heading("2.0.20")}).toHaveCount(0);\n  await page.getByRole('link', { name: /^Show all \\d+ releases$/ }).click();\n  await expect(${heading("2.0.20")}).toBeVisible();\n  await expect(${heading("2.0.19")}).toBeVisible();`);
    // An assertion in a later test does not count as checking the bot list.
    expect(updated.split(`await expect(${heading("2.0.20")}).toBeVisible();`)).toHaveLength(3);
    // Running it again changes nothing.
    expect(updateBrowser(updated, versions(28, 12))).toBe(updated);
  });

  it("keeps the current tests unchanged and refuses a changed shape or a short history", () => {
    expect(updateBrowser(browser, versions(27, 12))).toBe(browser);
    expect(() => updateBrowser(browser.replace("eight newest", "newest"), versions(28, 12))).toThrow(/exactly one/);
    expect(() => updateBrowser(browser, versions(28, 8))).toThrow(/more than 8/);
  });

  it("updates a dashboard worktree from its snapshot", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "arrakis-changelog-tests-"));
    directories.push(root);
    mkdirSync(path.join(root, "docs", "changelog"), { recursive: true });
    mkdirSync(path.dirname(path.join(root, PUBLIC_API_TEST as string)), { recursive: true });
    mkdirSync(path.dirname(path.join(root, BROWSER_TEST as string)), { recursive: true });
    writeFileSync(path.join(root, "docs", "changelog", "bot.md"), snapshot(versions(28, 12)));
    writeFileSync(path.join(root, PUBLIC_API_TEST as string), publicApi);
    writeFileSync(path.join(root, BROWSER_TEST as string), browser);
    expect(await updateAll(root)).toEqual([PUBLIC_API_TEST, BROWSER_TEST]);
    expect(readFileSync(path.join(root, PUBLIC_API_TEST as string), "utf8")).toContain("bot:2.0.28");
    expect(await updateAll(root)).toEqual([]);
  });
});
