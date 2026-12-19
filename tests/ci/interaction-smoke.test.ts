import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { beforeAll, describe, expect, it } from "vitest";

import { getStoreSnapshot } from "../helpers/storeSnapshot.js";

const execFileAsync = promisify(execFile);

/** Mirrors `REPORT_PREFIX` in scripts/smoke-interactions.mjs (kept literal so this file does not import the script). */
const REPORT_PREFIX = "INTERACTION_SMOKE_REPORT ";

interface SmokeResult {
  kind: "command" | "menu" | "button" | "menu-component";
  label: string;
  callbacks: number[];
  edits: number;
  followUps: number;
  errors: string[];
  denied: string | null;
  ms: number;
}

interface SmokeReport {
  results: SmokeResult[];
  rejections: string[];
}

/**
 * #62: every slash command (and each of its subcommands), every Apps command and every button and menu id is sent
 * through the real client with a recorded Discord API. A case passes when Discord received an answer, no Sapphire
 * error event fired and no promise was left rejected. The run uses a clean environment, so every optional
 * integration is off: this is the state a fresh install starts in, where most "not configured" bugs hide.
 *
 * Cases come from each command's own registration, so a new command is tested without editing this file, and a
 * command that fails to answer fails this check. `npm test` builds first, so this always tests the current code.
 */
describe("interaction smoke test", () => {
  let report: SmokeReport;

  beforeAll(async () => {
    const { stdout } = await execFileAsync(process.execPath, ["scripts/smoke-interactions.mjs"], {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", SMOKE_TIMEOUT_MS: "5000" },
      maxBuffer: 64 * 1024 * 1024,
      timeout: 15 * 60_000,
    });
    const line = stdout.split("\n").find((entry) => entry.startsWith(REPORT_PREFIX));
    if (!line) throw new Error(`The smoke script printed no report.\n${stdout.slice(-2_000)}`);
    report = JSON.parse(line.slice(REPORT_PREFIX.length)) as SmokeReport;
  }, 16 * 60_000);

  it("covers every slash command and Apps command", async () => {
    const { slashCommands } = await getStoreSnapshot();
    const tested = new Set(report.results.filter((result) => result.kind === "command").map((result) => result.label.slice(1).split(" ")[0]));
    // Each command's own name or its registered slash name: compare on the registered names the store reports.
    const missing = slashCommands.filter((name) => !tested.has(name));
    expect(missing).toEqual([]);
    expect(report.results.filter((result) => result.kind === "menu").map((result) => result.label).sort()).toEqual(["Apps > Report player", "Apps > Translate"]);
    expect(report.results.length).toBeGreaterThan(250);
  });

  it("answers every interaction", () => {
    const unanswered = report.results.filter((result) => result.callbacks.length === 0).map((result) => `${result.label} (${result.ms} ms)`);
    expect(unanswered).toEqual([]);
  });

  it("raises no errors and leaves no rejected promises", () => {
    const failed = report.results.filter((result) => result.errors.length > 0).map((result) => `${result.label}: ${result.errors.join("; ")}`);
    expect(failed).toEqual([]);
    expect(report.rejections).toEqual([]);
  });

  it("is not refused by a precondition (owner, permissions or cooldown)", () => {
    const denied = report.results.filter((result) => result.denied).map((result) => `${result.label}: ${result.denied}`);
    expect(denied).toEqual([]);
  });
});
