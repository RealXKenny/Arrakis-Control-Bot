import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Shared example requests and responses for the dashboard's bot API (see `tests/fixtures/bot-api/README.md`). The same
 * files live in the dashboard's `tests/fixtures/bot-api/`, where its routes must answer them exactly.
 */
export const BOT_API_FIXTURES = join(process.cwd(), "tests/fixtures/bot-api");

export interface BotApiExample {
  query?: Record<string, string>;
  request?: unknown;
  status: number;
  response: Record<string, unknown>;
}

export interface BotApiContract { method: "GET" | "POST"; path: string; examples: Record<string, BotApiExample> }

export function botApiContractFiles(): string[] {
  return readdirSync(BOT_API_FIXTURES).filter((name) => name.endsWith(".json")).sort();
}

export function botApiContract(file: string): BotApiContract {
  return JSON.parse(readFileSync(join(BOT_API_FIXTURES, file), "utf8")) as BotApiContract;
}

export function botApiExample(file: string, name: string): BotApiExample {
  const example = botApiContract(file).examples[name];
  if (!example) throw new Error(`No "${name}" example in ${file}`);
  return example;
}

/** A fetch stand-in that answers the example and records what the client sent. */
export function answering(example: BotApiExample) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const fetcher = ((input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: new URL(String(input instanceof Request ? input.url : input)), init });
    // Every bot call carries a request id the dashboard keeps as it is (its pattern in src/server/pages-api.ts).
    const requestId = (init.headers as Record<string, string> | undefined)?.["X-Request-ID"];
    if (!requestId || !/^bot-[A-Za-z0-9._:-]{1,124}$/.test(requestId)) return Promise.reject(new Error(`Missing or invalid X-Request-ID: ${String(requestId)}`));
    return Promise.resolve(new Response(JSON.stringify(example.response), { status: example.status, headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  return { fetcher, calls };
}

/** A copy of a JSON object without the named fields. */
export function omit(value: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}
