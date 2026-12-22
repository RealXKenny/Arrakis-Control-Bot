import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
// @ts-expect-error The export script is plain JavaScript run by Node; its JSDoc is the type contract.
import { render, slim } from "../../scripts/export-bot-commands.mjs";

const execFileAsync = promisify(execFile);

interface ExportedCommand {
  name: string;
  description?: string;
  ctx?: string;
  default_member_permissions?: string;
  options?: ExportedCommand[];
}

describe("command export for the documentation site (#64)", () => {
  it("keeps data/commands.json in step with the registered commands", async () => {
    // The documentation site's command reference is built from this file in each released tag, so a stale file would
    // publish a stale list. Fix a failure with: npm run build && npm run commands:export
    const { stdout } = await execFileAsync(process.execPath, ["scripts/export-bot-commands.mjs", "--check"], { cwd: process.cwd() });
    expect(stdout).toContain("matches the registered commands");
  }, 60_000);

  it("lists every slash command once, the two Apps menus last, and no translations", () => {
    const commands = JSON.parse(readFileSync("data/commands.json", "utf8")) as ExportedCommand[];
    const slash = commands.filter((command) => !command.ctx);
    expect(slash).toHaveLength(47);
    expect(new Set(slash.map((command) => command.name)).size).toBe(slash.length);
    expect(commands.slice(-2).map((command) => [command.name, command.ctx])).toEqual([
      ["Report player", "user"],
      ["Translate", "message"],
    ]);
    expect(slash.every((command) => typeof command.description === "string" && command.description.length > 0)).toBe(true);
    expect(JSON.stringify(commands)).not.toContain("_localizations");
    // Staff commands keep the permission Discord hides them behind.
    expect(slash.find((command) => command.name === "giveaway")?.default_member_permissions).toBe("32");
  });

  it("keeps only the fields the reference needs, in a fixed order", () => {
    const node = {
      type: 1,
      name: "bank",
      description_localizations: { de: "Bank" },
      description: "Your bank",
      default_member_permissions: 32n,
      contexts: [0],
      options: [{ type: 3, name: "item", description: "Item", required: true, autocomplete: true, choices: [{ name: "A", name_localizations: {}, value: "a" }] }],
    };
    expect(render([slim(node)])).toBe(
      `${JSON.stringify(
        [
          {
            name: "bank",
            description: "Your bank",
            type: 1,
            default_member_permissions: "32",
            options: [{ name: "item", description: "Item", type: 3, required: true, autocomplete: true, choices: [{ name: "A", value: "a" }] }],
          },
        ],
        null,
        2,
      )}\n`,
    );
    expect(slim({ name: "x", type: 3, required: false, options: [] })).toEqual({ name: "x", type: 3 });
  });
});
