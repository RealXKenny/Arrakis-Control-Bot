import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { decodeGameChat, encodeMapChat, formatDiscordRelay } from "../../../src/modules/chat/gameChatProtocol.js";

/**
 * Shared chat.map examples (see `tests/fixtures/chat-map/README.md`), byte-identical to the dashboard's copy. The bot's
 * codec must write and read them exactly, and its Discord relay line must be the one the dashboard parses back.
 */
const FIXTURES = join(process.cwd(), "tests/fixtures/chat-map");

interface EncodeExample { funcomId: string; message: string; displayName?: string; id: string; now: string; body: string }
interface Decoded { id: string; sender: string; text: string; channelType: string; displayName?: string; timestamp?: string }
interface DecodeExample { allowProximity: boolean; body: string; decoded: Decoded | null }
interface RelayExample { author: string; owner: boolean; content: string; text: string; parsed: { senderName: string; content: string } }

const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(FIXTURES, name), "utf8")) as T;
const mapChat = fixture<{ encode: Record<string, EncodeExample>; decode: Record<string, DecodeExample> }>("map-chat.json");
const relay = fixture<{ botFuncomId: string; examples: Record<string, RelayExample> }>("discord-relay.json");

describe("shared chat.map contract", () => {
  it.each(Object.entries(mapChat.encode))("encodes %s exactly as the example body", (_name, example) => {
    const encoded = encodeMapChat(example.funcomId, example.message, example.displayName, example.id, new Date(example.now));
    expect(encoded.id).toBe(example.id);
    expect(encoded.body.toString("utf8")).toBe(example.body);
  });

  it.each(Object.entries(mapChat.decode))("decodes %s", (_name, example) => {
    const decoded = decodeGameChat(Buffer.from(example.body, "utf8"), example.allowProximity);
    if (!example.decoded) return expect(decoded).toBeNull();
    const { id, sender, text, channelType } = example.decoded;
    expect(decoded).toEqual({ id, sender, text, channelType });
  });

  it.each(Object.entries(relay.examples))("writes the Discord relay line %s", (_name, example) => {
    expect(formatDiscordRelay(example.author, example.owner, example.content)).toBe(example.text);
  });

  it("writes a relay line whose first \": \" ends the name", () => {
    for (const example of Object.values(relay.examples)) {
      const text = formatDiscordRelay(example.author, example.owner, example.content);
      const name = text.slice(text.indexOf("] ") + 2).replace(/^\[Owner\] /, "");
      expect(name.slice(0, name.indexOf(": "))).toBe(example.parsed.senderName);
    }
  });

  const other = process.env.ARRAKIS_DASHBOARD_DIR;
  it.skipIf(!other)("are byte-identical to the dashboard's copy when ARRAKIS_DASHBOARD_DIR points at a dashboard checkout", () => {
    const theirs = join(resolve(other ?? "."), "tests/fixtures/chat-map");
    const names = (dir: string): string[] => readdirSync(dir).sort();
    expect(names(theirs)).toEqual(names(FIXTURES));
    for (const name of names(FIXTURES)) expect(readFileSync(join(theirs, name), "utf8"), name).toBe(readFileSync(join(FIXTURES, name), "utf8"));
  });
});
