import { ComponentType, MessageFlags, MessageFlagsBitField, MessagePayload, SeparatorSpacingSize } from "discord.js";

import { decorateComponents, decorateText } from "./duneEmoji.js";
import { PANEL_COLORS } from "./panelStyle.js";

/** Marks the containers made here, so a later edit can tell them from hand-built panels. */
const PANEL_ID = 4040;
/** Set on a send that must stay ordinary text, such as relayed chat or a link that needs its preview. */
const plain = new WeakSet<object>();

type Json = Record<string, unknown> & { type?: number; id?: number; content?: unknown; components?: Json[] };

const plainMessage = <T extends object>(options: T): T => { plain.add(options); return options; };

const toJson = (component: unknown): Json => {
  const value = component as { toJSON?: () => unknown };
  return (typeof value?.toJSON === "function" ? value.toJSON() : component) as Json;
};

const textOf = (node: Json): string[] => [
  ...(node.type === ComponentType.TextDisplay && typeof node.content === "string" ? [node.content] : []),
  ...(node.components ?? []).flatMap((child) => textOf(toJson(child))),
];

/** What a message says, whether it was sent as plain text or as a panel. */
function messageText(message: { content?: string | null; components?: readonly unknown[] }): string {
  return message.content || (message.components ?? []).flatMap((component) => textOf(toJson(component))).join("\n");
}

const isRow = (component: Json): boolean => component.type === ComponentType.ActionRow;

/** A message's button rows, wherever they sit: inside its panel, or at the top level. */
function messageRows<T extends { type: number }>(message: { components: readonly T[] }): readonly T[] {
  const box = message.components.find((component) => component.type === ComponentType.Container && ((component as { id?: number }).id ?? toJson(component).id) === PANEL_ID);
  const nested = (box as { components?: readonly T[] } | undefined)?.components;
  return nested ? nested.filter((component) => component.type === ComponentType.ActionRow) : message.components;
}

function panel(content: string, rows: Json[]): Json {
  return {
    type: ComponentType.Container,
    id: PANEL_ID,
    accent_color: PANEL_COLORS.accent,
    components: [
      { type: ComponentType.TextDisplay, content },
      ...(rows.length ? [{ type: ComponentType.Separator, spacing: SeparatorSpacingSize.Small }, ...rows] : []),
    ],
  };
}

/**
 * The same send or edit with its text inside the shared panel. Anything that is not only text and buttons (embeds,
 * files, polls, hand-built panels) is returned unchanged. `existing` holds the components of the message being edited.
 */
function panelOptions(options: Record<string | symbol, unknown>, existing: readonly unknown[] = []): Record<string | symbol, unknown> {
  const filled = (key: string): boolean => Array.isArray(options[key]) && (options[key] as unknown[]).length > 0;
  if (plain.has(options) || options.username || options.poll || options.forward || options.tts) return options;
  if (filled("embeds") || filled("files") || filled("stickers")) return options;

  const flags = new MessageFlagsBitField((options.flags ?? 0) as number).bitfield;
  const given = Array.isArray(options.components) ? (options.components as unknown[]).map(toJson) : undefined;
  if (given && !given.every(isRow)) return options;

  const current = existing.map(toJson).find((component) => component.id === PANEL_ID);
  const keptRows = (current?.components ?? []).map(toJson).filter(isRow);
  const content = typeof options.content === "string" && options.content.trim()
    ? options.content
    // Buttons changed on a panel: keep what it says.
    : options.content === undefined && current && given ? textOf(current).join("\n") : "";
  if (!content) return options;

  return { ...options, content: null, components: [panel(content, given ?? keptRows)], flags: flags | MessageFlags.IsComponentsV2 };
}

let installed = false;

/** Every text message the bot sends, replies with or edits goes through this one place. */
function installPanelMessages(): void {
  if (installed) return;
  installed = true;
  const prototype = MessagePayload.prototype as unknown as {
    resolveBody(this: { body: unknown; options: Record<string, unknown>; target: { components?: unknown[]; message?: { components?: unknown[] } | null } }): unknown;
  };
  const resolveBody = prototype.resolveBody;
  prototype.resolveBody = function () {
    if (!this.body) this.options = panelOptions(this.options, this.target?.components ?? this.target?.message?.components ?? []) as Record<string, unknown>;
    const built = !this.body;
    const result = resolveBody.call(this);
    // The body is a fresh copy of the components, so swapping emoji in it leaves the builders untouched.
    if (built && this.body) {
      const body = this.body as { components?: unknown; content?: unknown; embeds?: unknown };
      decorateComponents(body.components);
      // Relayed game chat and webhook posts are players' own words.
      if (!plain.has(this.options) && !this.options.username) decorateText(body);
    }
    return result;
  };
}

export { installPanelMessages, messageRows, messageText, panelOptions, plainMessage };
