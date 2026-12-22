// Copies the bot API examples from the dashboard, their single source (#98). Change them there, then run
//   npm run fixtures:sync [-- <dashboard checkout>]
// The default checkout is ../Arrakis-Control-Dashboard. `npm run updater:sync:check` still compares the two copies.
/* global console, process */
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dashboard = path.resolve(process.argv[2] ?? path.join(root, "..", "Arrakis-Control-Dashboard"));
const source = path.join(dashboard, "tests", "fixtures", "bot-api");
const target = path.join(root, "tests", "fixtures", "bot-api");

if (!existsSync(source)) {
  console.error(`No bot API examples in ${source}. Pass the path of a dashboard checkout.`);
  process.exit(1);
}
const wanted = new Set(readdirSync(source));
for (const name of readdirSync(target)) if (!wanted.has(name)) rmSync(path.join(target, name));
cpSync(source, target, { recursive: true });
console.log(`Copied ${wanted.size} files from ${source}.`);
