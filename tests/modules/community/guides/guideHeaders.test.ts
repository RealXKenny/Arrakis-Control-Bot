import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { GUIDES_DIRECTORY, parseGuide } from "../../../../src/modules/community/guides/guideLibrary.js";

/** Characters a plain YAML value may not start with, and text it may not hold, without quotes. */
const PLAIN_START = /^[-?:,[\]{}#&*!|>'"%@`]/;
const PLAIN_INSIDE = /: | #/;

/** Problems that keep a header from being plain YAML: the subset the guides use (scalars and one list of sources). */
function headerProblems(header: string): string[] {
  const problems: string[] = [];
  const keys = new Set<string>();
  let listKey: string | null = null;
  for (const line of header.split("\n")) {
    const item = /^ {2}- (.+)$/.exec(line);
    if (item) {
      if (!listKey) problems.push(`list item without a key: ${line}`);
      else if (PLAIN_START.test(item[1]!) || PLAIN_INSIDE.test(item[1]!)) problems.push(`list item needs quotes: ${line}`);
      continue;
    }
    const field = /^([a-z]+):(?: (.*))?$/.exec(line);
    if (!field) {
      problems.push(`not a "key: value" line: ${line}`);
      continue;
    }
    const [, key, value] = field;
    if (keys.has(key!)) problems.push(`duplicate key "${key}" (use a list)`);
    keys.add(key!);
    listKey = value === undefined ? key! : null;
    if (value === undefined) continue;
    if (value.startsWith('"')) {
      try {
        if (typeof JSON.parse(value) !== "string") problems.push(`bad quoted value: ${line}`);
      } catch {
        problems.push(`bad quoted value: ${line}`);
      }
    } else if (PLAIN_START.test(value) || PLAIN_INSIDE.test(value)) problems.push(`value needs quotes: ${line}`);
  }
  return problems;
}

const files = readdirSync(GUIDES_DIRECTORY, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((topic) => readdirSync(path.join(GUIDES_DIRECTORY, topic.name)).filter((file) => file.endsWith(".md")).map((file) => [topic.name, file] as const));

describe("guide headers", () => {
  it("finds the guides", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(files)("%s/%s has a plain YAML header that loads", (topic, file) => {
    const text = readFileSync(path.join(GUIDES_DIRECTORY, topic, file), "utf8");
    const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1];
    expect(header, "--- header").toBeDefined();
    expect(headerProblems(header!)).toEqual([]);
    expect(parseGuide(topic as never, file, text).title).not.toMatch(/^["']/);
  });

  it("reads quoted titles and source lists, and the older one-line-per-source form", () => {
    const listed = parseGuide("guides", "01-a.md", '---\ntitle: "Trials of Aql: every \\"door\\""\nsource:\n  - https://a.example/one\n  - https://a.example/two\ntags: Quests\n---\nBody');
    expect(listed).toMatchObject({ title: 'Trials of Aql: every "door"', sources: ["https://a.example/one", "https://a.example/two"], tags: ["Quests"] });
    const older = parseGuide("guides", "01-a.md", "---\ntitle: It's fine\nsource: https://a.example/one\nsource: https://a.example/two\n---\nBody");
    expect(older).toMatchObject({ title: "It's fine", sources: ["https://a.example/one", "https://a.example/two"] });
    expect(headerProblems("title: Trials of Aql: every location")).toEqual(["value needs quotes: title: Trials of Aql: every location"]);
    expect(headerProblems("source: https://a\nsource: https://b")).toEqual(['duplicate key "source" (use a list)']);
  });
});

describe("how-to guides", () => {
  it("never send members to the removed verify captcha (#148)", () => {
    const mentions = files.filter(([topic, file]) => /captcha|verify channel|VERIFY_CHANNEL_ID/i.test(readFileSync(path.join(GUIDES_DIRECTORY, topic, file), "utf8")));
    expect(mentions).toEqual([]);
  });
});
