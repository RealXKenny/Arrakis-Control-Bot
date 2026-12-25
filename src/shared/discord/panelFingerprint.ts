import { createHash } from "node:crypto";

import { decorateComponents, decorateText } from "./duneEmoji.js";
import { panelOptions } from "./panelMessages.js";

type Json = Record<string, unknown>;

/** A footer such as "Updated <t:…:R>" moves on every read; on its own it is no reason to edit a post. */
const settled = (text: string): string => text.replace(/^-#.*(?:Updated|Last change).*$/gm, (line) => line.replace(/<t:\d+(?::\w)?>/g, "<t>"));

/** The components as Discord would receive them: wrapped in the shared panel, with the bot's own emoji. */
function outgoing(payload: object): { options: Json; components: unknown } {
  const options = panelOptions(payload as Record<string, unknown>) as Json;
  const list = (Array.isArray(options.components) ? options.components : []) as Array<{ toJSON?: () => unknown }>;
  const components = JSON.parse(JSON.stringify(list.map((component) => component.toJSON?.() ?? component))) as unknown;
  decorateComponents(components as Parameters<typeof decorateComponents>[0]);
  return { options, components };
}

/** A hash of everything a post would contain, or null when a file in it cannot be read in advance. */
function panelFingerprint(payload: object): string | null {
  const { options, components } = outgoing(payload);
  const files: string[] = [];
  for (const file of (Array.isArray(options.files) ? options.files : []) as unknown[]) {
    const { attachment, name } = (typeof file === "object" && file && "attachment" in file ? file : { attachment: file }) as { attachment: unknown; name?: unknown };
    if (!Buffer.isBuffer(attachment) && typeof attachment !== "string") return null;
    files.push(`${typeof name === "string" ? name : ""}:${createHash("sha256").update(attachment).digest("hex")}`);
  }
  const text = JSON.parse(JSON.stringify({ content: options.content ?? null, embeds: options.embeds ?? [] })) as { content: unknown; embeds: unknown };
  decorateText(text);
  const body = JSON.stringify([text.content, text.embeds, components, files], (_key, value: unknown) => (typeof value === "string" ? settled(value) : value));
  return createHash("sha256").update(body).digest("hex").slice(0, 32);
}

/** The words and controls of a component tree; Discord rewrites the rest (ids, picture addresses) when it stores it. */
function wording(node: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(node)) {
    for (const child of node) wording(child, out);
    return out;
  }
  if (typeof node !== "object" || node === null) return out;
  const { toJSON } = node as { toJSON?: () => unknown };
  const item = (typeof toJSON === "function" ? toJSON.call(node) : node) as Json;
  const said = ["content", "label", "custom_id", "url", "value", "description", "placeholder", "disabled"]
    .filter((key) => !(key === "url" && item.type !== 2) && item[key] !== undefined && item[key] !== null && item[key] !== false)
    .map((key) => [key, typeof item[key] === "string" ? settled(item[key]) : item[key]]);
  if (said.length) out.push(said);
  for (const key of ["components", "accessory", "options"]) wording(item[key], out);
  return out;
}

/** True when the posted message already says what the payload would make it say. */
function saysTheSame(message: { components?: readonly unknown[] }, payload: object): boolean {
  const next = wording(outgoing(payload).components);
  return next.length > 0 && JSON.stringify(wording(message.components ?? [])) === JSON.stringify(next);
}

export { panelFingerprint, saysTheSame };
