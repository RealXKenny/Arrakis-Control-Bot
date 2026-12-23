import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

interface EggVariable {
  env_variable: string;
  default_value: string;
  rules: string;
  user_viewable: boolean;
  user_editable: boolean;
}

interface Egg {
  meta: { version: string };
  docker_images: Record<string, string>;
  startup: string;
  config: { startup: string; stop: string };
  scripts: { installation: { script: string; container: string; entrypoint: string } };
  variables: EggVariable[];
}

const root = path.resolve(import.meta.dirname, "../../..");
const egg = JSON.parse(fs.readFileSync(path.join(root, "pterodactyl", "egg-arrakis-control-bot.json"), "utf8")) as Egg;
const template = fs.readFileSync(path.join(root, ".env.example"), "utf8");

describe("Pterodactyl egg", () => {
  it("exposes an optional dashboard URL for changelog announcements", () => {
    expect(egg.variables.find((variable) => variable.env_variable === "DASHBOARD_URL")).toMatchObject({
      default_value: "", rules: "nullable|string", user_viewable: true, user_editable: true,
    });
  });
  it("exposes every documented bot setting once without placeholder credentials", () => {
    const documented = [...template.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
    const included = egg.variables.map((variable) => variable.env_variable);

    expect(included).toEqual(["RELEASE_TAG", "ALLOW_UNVERIFIED_RELEASE", ...documented]);
    expect(new Set(included).size).toBe(included.length);
    expect(egg.variables.some((variable) => variable.default_value.includes("replace_with_"))).toBe(false);
    for (const key of ["TOKEN", "CONSOLE_URL", "CONSOLE_API_KEY"]) {
      expect(egg.variables.find((variable) => variable.env_variable === key)).toMatchObject({
        default_value: "",
        rules: "required|string",
      });
    }
  });

  it("installs a verified source release and waits for a shard readiness message", () => {
    expect(egg.meta.version).toBe("PTDL_v2");
    expect(Object.values(egg.docker_images)).toEqual(["ghcr.io/ptero-eggs/yolks:nodejs_24"]);
    expect(egg.startup).toBe("cd /home/container && exec node scripts/updater/supervisor.mjs");
    expect(fs.existsSync(path.join(root, "scripts/updater/supervisor.mjs"))).toBe(true);
    const release = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).arrakisRelease as { start: string[]; readyPattern: string };
    expect(release.start).toEqual(["node", "dist/src/index.js"]);
    // The updater's health check waits for the same line the panel does, but only for a ready shard, never an error.
    expect(release.readyPattern.startsWith(JSON.parse(egg.config.startup).done)).toBe(true);
    expect(new RegExp(release.readyPattern).test("Discord shard 0 is ready.")).toBe(true);
    expect(new RegExp(release.readyPattern).test("Discord shard 0 process exited unexpectedly.")).toBe(false);
    expect(egg.scripts.installation.container).toBe("node:24-bookworm");
    const installer = egg.scripts.installation.script;
    expect(installer).toContain("sha256sum --check --status");
    expect(installer).toContain("select(.draft == false and .prerelease == false)");
    expect(installer).toContain("duplicate archive assets");
    expect(installer).toContain("tar -tvzf");
    expect(installer).toContain("su -s /bin/bash node");
    expect(installer).toContain("node scripts/download-model.mjs' || echo");
    expect(installer.indexOf("sha256sum --check --status")).toBeLessThan(installer.indexOf('tar -xzf'));
    expect(JSON.parse(egg.config.startup)).toEqual({ done: "Discord shard" });
    expect(egg.config.stop).toBe("^C");
  });
});

describe("egg secrets and configuration sync", () => {
  it("lets the server owner view and edit every variable and ships no real credential values", () => {
    for (const variable of egg.variables) {
      expect(variable, variable.env_variable).toMatchObject({ user_viewable: true, user_editable: true });
    }
    for (const key of ["TOKEN", "CONSOLE_API_KEY", "ADAPTER_TOKEN", "API_KEY", "DATABASE_URL", "RABBITMQ_URL", "LAVALINK_PASSWORD", "AUTO_UPDATE_GITHUB_TOKEN", "UPDATE_WEBHOOK_SECRET", "PTERODACTYL_APPLICATION_KEY", "PTERODACTYL_CLIENT_KEY", "PTERODACTYL_ADMIN_PASSWORD", "PTERODACTYL_ADMIN_TOTP_SECRET"]) {
      expect(egg.variables.find((variable) => variable.env_variable === key), key).toMatchObject({ default_value: "" });
    }
  });

  it("offers every setting the bot reads and nothing it does not", () => {
    const source = (directory: string): string[] =>
      fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? source(path.join(directory, entry.name)) : entry.name.endsWith(".ts") ? [path.join(directory, entry.name)] : [],
      );
    const code = source(path.join(root, "src")).map((file) => fs.readFileSync(file, "utf8")).join("\n");
    const internal = new Set(["NODE_ENV", "BOT_VERSION", "SHARDS", "DISCORD_SHARD_ID"]);
    const read = new Set([...code.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)].map((match) => match[1]).filter((key) => !internal.has(key) && !/^(TERM|COLUMNS|NO_COLOR|FORCE_COLOR|P_SERVER_UUID)$/.test(key)));
    const offered = new Set(egg.variables.map((variable) => variable.env_variable));
    expect([...read].filter((key) => !offered.has(key))).toEqual([]);
    const deployment = new Set(["RELEASE_TAG", "ALLOW_UNVERIFIED_RELEASE", "UPDATE_WEBHOOK_SECRET", "PTERODACTYL_URL", "PTERODACTYL_APPLICATION_KEY", "PTERODACTYL_CLIENT_KEY", "PTERODACTYL_SYNC", "PTERODACTYL_EGG_SYNC", "PTERODACTYL_ADMIN_USER", "PTERODACTYL_ADMIN_PASSWORD", "PTERODACTYL_ADMIN_TOTP_SECRET"]);
    for (const variable of egg.variables) {
      if (deployment.has(variable.env_variable) || variable.env_variable.startsWith("AUTO_UPDATE_")) continue;
      expect(code, variable.env_variable).toContain(variable.env_variable);
    }
  });

  it("is regenerated from .env.example", () => {
    const documented = [...template.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
    expect(documented.filter((key) => key.startsWith("AUTO_UPDATE_"))).toHaveLength(11);
  });
});

describe("egg variables pass the panel rules", () => {
  // Names the panel reserves (in any letter case) or that Wings sets itself and skips in an egg.
  const reserved = ["SERVER_MEMORY", "SERVER_IP", "SERVER_PORT", "ENV", "HOME", "USER", "STARTUP", "SERVER_UUID", "UUID", "TZ"];
  const knownRules = new Set(["required", "nullable", "string", "integer", "numeric", "url", "in", "min", "max", "between", "size", "regex", "gt"]);
  /** Settings the bot cannot start without: they stay required, so the panel asks for them. */
  const requiredEmpty = new Set(["TOKEN", "CONSOLE_URL", "CONSOLE_API_KEY"]);
  const split = (rule: string): [string, string] => {
    const separator = rule.indexOf(":");
    return separator === -1 ? [rule, ""] : [rule.slice(0, separator), rule.slice(separator + 1)];
  };
  const pattern = (rules: string): RegExp => {
    const argument = split(rules.split("|").find((rule) => rule.startsWith("regex:"))!)[1];
    return new RegExp(argument.slice(1, argument.lastIndexOf("/")));
  };

  it("uses valid, unreserved, upper-case environment names", () => {
    for (const { env_variable: name } of egg.variables) {
      expect(name, name).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(reserved, name).not.toContain(name.toUpperCase());
    }
  });

  it("only uses known rules, so no regular expression is cut at a | and every rule parses", () => {
    for (const { env_variable: name, rules } of egg.variables) {
      for (const rule of rules.split("|")) expect(knownRules.has(split(rule)[0]), `${name}: ${rule}`).toBe(true);
      expect(rules.length, name).toBeLessThanOrEqual(191);
    }
  });

  it("gives every variable a default that passes its own rules", () => {
    for (const { env_variable: name, default_value: raw, rules } of egg.variables) {
      const value = raw.trim();
      const parts = rules.split("|");
      const names = parts.map((rule) => split(rule)[0]);
      if (!value) {
        // The panel turns an empty value into null: it needs nullable, unless the setting is deliberately required.
        expect(names, name).toContain(requiredEmpty.has(name) ? "required" : "nullable");
        continue;
      }
      const numeric = names.includes("integer") || names.includes("numeric");
      for (const rule of parts) {
        const [ruleName, argument] = split(rule);
        if (ruleName === "integer") expect(value, name).toMatch(/^-?\d+$/);
        if (ruleName === "numeric") expect(Number.isFinite(Number(value)), name).toBe(true);
        if (ruleName === "gt") expect(Number(value), name).toBeGreaterThan(Number(argument));
        if (ruleName === "in") expect(argument.split(","), name).toContain(value);
        if (ruleName === "regex") expect(pattern(rules).test(value), name).toBe(true);
        if (["min", "max", "between"].includes(ruleName)) {
          const measured = numeric ? Number(value) : value.length;
          const [low, high] = argument.split(",").map(Number);
          if (ruleName === "min") expect(measured, name).toBeGreaterThanOrEqual(low);
          if (ruleName === "max") expect(measured, name).toBeLessThanOrEqual(low);
          if (ruleName === "between") expect(measured >= low && measured <= high, name).toBe(true);
        }
      }
    }
  });

  it("accepts update windows from 00:00 to 23:59 and rejects hours past 23", () => {
    const window = pattern(egg.variables.find((variable) => variable.env_variable === "AUTO_UPDATE_WINDOW_UTC")!.rules);
    for (const value of ["00:00-23:59", "03:00-05:00", "19:30-20:15", "22:00-02:00"]) expect(window.test(value), value).toBe(true);
    for (const value of ["24:00-01:00", "03:00-29:00", "3:00-05:00", "03:60-05:00", "03:00-05:00 "]) expect(window.test(value), value).toBe(false);
  });

  it("types switches and numbers the way the bot reads them", () => {
    const rules = (key: string) => egg.variables.find((variable) => variable.env_variable === key)?.rules;
    expect(rules("CHATBOT_WEB")).toBe("nullable|string|in:true,false");
    // The bot also accepts 1/0, yes/no and on/off here, so every spelling it reads stays valid in the panel.
    expect(rules("DATABASE_SSL")).toBe("nullable|string|in:true,false,1,0,yes,no,on,off");
    expect(rules("MUSIC_VOLUME")).toBe("nullable|integer|min:0|max:100");
    expect(rules("INTERACTION_COOLDOWN_MS")).toBe("required|numeric|gt:0");
  });
});
