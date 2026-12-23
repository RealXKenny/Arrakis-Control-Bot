import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The registered command definitions for `/help` (#147): descriptions and options of every slash command, subcommand
 * and "Apps" menu command, read from `data/commands.json`.
 *
 * That file is written from the built command code by `npm run commands:export`, and `tests/ci/command-export.test.ts`
 * fails while it differs from what the commands register, so it always matches the commands of the release it ships
 * in. Reading it here gives `/help` the description and options of every subcommand (the command store only knows the
 * top-level commands) without loading command builders into the help module.
 *
 * A missing or unreadable file is not an error: `/help` then shows what the catalog itself knows and builds no
 * examples, so a broken install still answers.
 */

/** Discord's option types (ApplicationCommandOptionType) that `/help` turns into example values. */
const OPTION = { subcommand: 1, group: 2, string: 3, integer: 4, boolean: 5, user: 6, channel: 7, role: 8, mentionable: 9, number: 10, attachment: 11 } as const;

interface ReferenceOption {
  name: string;
  description?: string;
  type: number;
  required?: boolean;
  autocomplete?: boolean;
  choices?: { name: string; value: string | number }[];
  options?: ReferenceOption[];
}

interface ReferenceCommand extends ReferenceOption {
  /** "message" or "user" for an Apps (right-click) command. */
  ctx?: string;
}

export interface CommandReference {
  /** `remind me`, `music playlist save`, or the Apps command's name. */
  path: string;
  description: string;
  options: readonly ReferenceOption[];
  /** "user" or "message" for an Apps (right-click) command; undefined for a slash command. */
  app?: "user" | "message";
}

const FILE = path.resolve(process.cwd(), "data", "commands.json");

let cached: ReadonlyMap<string, CommandReference> | null = null;

/** Flattens commands into leaves: one entry per runnable command path. */
export function flattenCommands(commands: readonly ReferenceCommand[]): Map<string, CommandReference> {
  const leaves = new Map<string, CommandReference>();
  const add = (pathName: string, node: ReferenceOption, app?: "user" | "message") =>
    leaves.set(pathName, { path: pathName, description: node.description ?? "", options: node.options ?? [], ...(app ? { app } : {}) });
  for (const command of commands) {
    if (command.ctx) {
      add(command.name, command, command.ctx === "user" ? "user" : "message");
      continue;
    }
    const children = (command.options ?? []).filter((option) => option.type === OPTION.subcommand || option.type === OPTION.group);
    if (!children.length) add(command.name, command);
    for (const child of children) {
      if (child.type === OPTION.group) for (const sub of child.options ?? []) add(`${command.name} ${child.name} ${sub.name}`, sub);
      else add(`${command.name} ${child.name}`, child);
    }
  }
  return leaves;
}

/** Every command leaf by path; empty when `data/commands.json` cannot be read. Read once per process. */
export function commandReference(file = FILE): ReadonlyMap<string, CommandReference> {
  if (cached && file === FILE) return cached;
  let leaves: Map<string, CommandReference>;
  try {
    leaves = flattenCommands(JSON.parse(readFileSync(file, "utf8")) as ReferenceCommand[]);
  } catch {
    leaves = new Map();
  }
  if (file === FILE) cached = leaves;
  return leaves;
}

/**
 * Hand-written examples for the commands members use most, where a real value says more than a placeholder. Every key
 * must be a command path in `data/commands.json`; `tests/modules/help/helpBrowser.test.ts` checks that.
 */
export const CURATED_EXAMPLES: Readonly<Record<string, string>> = Object.freeze({
  "remind me": "/remind me in:2h what:Check the spice field",
  "market-watch add": "/market-watch add item:Spice Melange below:150",
  "market-history": "/market-history item:Plastanium Ingot",
  "bank withdraw solaris": "/bank withdraw solaris amount:5000",
  "bank history": "/bank history page:2",
  "bank pay": "/bank pay member:@Stilgar amount:5000 note:For the water",
  "bank withdraw item": "/bank withdraw item item:Spice Melange quantity:20",
  "level card": "/level card color:Spice orange",
  "bounty post": "/bounty post target:Feyd amount:10000",
  "duel": "/duel member:@Feyd amount:500 game:Dice",
  "friends add": "/friends add player:Chani",
  "job post": "/job post kind:Crafting order title:Ornithopter wing reward:5000 Solari",
  "gifts join": "/gifts join wishlist:anything spicy",
  "friends alerts": "/friends alerts state:Off",
  "crowd-alerts quiet": "/crowd-alerts quiet players:10",
  "crowd-alerts busy": "/crowd-alerts busy players:60",
  "chat ask": "/chat ask message:When is the next Coriolis storm?",
  "music play": "/music play query:Desert Rose",
  "music volume": "/music volume level:40",
  "music playlist save": "/music playlist save name:Deep Desert run",
  "voice rename": "/voice rename name:Spice harvest crew",
  "voice limit": "/voice limit users:4",
  "voice permit": "/voice permit member:@Chani",
  "trade answer": "/trade answer code:K7Q2",
  "giveaway start": "/giveaway start prize:Ornithopter duration:2d",
  "build show": "/build show id:1a2b3c4d",
  "loan offer": "/loan offer member:@Chani amount:5000 due:2027-01-31",
  "loan repaid": "/loan repaid id:1a2b3c4d amount:1000",
  "tournament create": "/tournament create name:Winter duels",
  "tournament winner": "/tournament winner id:1a2b3c4d name:chani",
  "clip submit": "/clip submit title:Worm escape url:https://youtu.be/abc",
  "award vote": "/award vote id:1a2b3c4d name:Stilgar",
  "mentor": "/mentor question:How do I build my first base?",
  "giveaway series": "/giveaway series prizes:Stillsuit; Ornithopter; Solari starts:12-13 6pm",
  "poll create": "/poll create question:Next event night? answers:Friday, Saturday duration:1d",
  "player catalog": "/player catalog catalog:items query:spice",
});

/** A readable value for one option: its first choice, or a placeholder for its type. */
function exampleValue(option: ReferenceOption): string {
  if (option.choices?.length) return option.choices[0]!.name;
  // Autocomplete values (ids, items, watches) are picked from Discord's list, whatever their type.
  if (option.autocomplete) return `<pick ${option.name}>`;
  switch (option.type) {
    case OPTION.integer:
    case OPTION.number:
      return "10";
    case OPTION.boolean:
      return "True";
    case OPTION.user:
    case OPTION.mentionable:
      return "@member";
    case OPTION.channel:
      return "#channel";
    case OPTION.role:
      return "@role";
    case OPTION.attachment:
      return "(file)";
    default:
      return `<${option.name}>`;
  }
}

/**
 * A short example for a command: a curated one when there is one, else the command with each required option filled
 * with a readable value (`/voice setup join:#channel category:#channel panel:#channel`). Apps commands are run from a
 * right-click menu, so their example says where to find them. Undefined when the command is not in the reference.
 */
export function commandExample(pathName: string, reference: ReadonlyMap<string, CommandReference> = commandReference()): string | undefined {
  const curated = CURATED_EXAMPLES[pathName];
  if (curated) return curated;
  const command = reference.get(pathName);
  if (!command) return undefined;
  if (command.app) return `Right-click a ${command.app === "user" ? "member" : "message"} > Apps > ${command.path}`;
  const required = command.options.filter((option) => option.required);
  return [`/${pathName}`, ...required.map((option) => `${option.name}:${exampleValue(option)}`)].join(" ");
}
