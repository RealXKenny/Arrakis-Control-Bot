import type { Message } from "discord.js";

import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { collectComponentText } from "../ticketComponentText.js";

/** One message as the dashboard draws it in a closed ticket's transcript. */
interface DeskMessage {
  id: string;
  authorId: string;
  name: string;
  avatarUrl: string | null;
  bot: boolean;
  staff: boolean;
  at: string;
  content: string;
  embeds: { title: string | null; text: string }[];
  attachments: { name: string; url: string; image: boolean }[];
}

/** Most messages sent with one transcript; longer tickets are drawn from the text transcript instead. */
const MAX_DESK_MESSAGES = 500;
const MAX_DESK_BYTES = 600_000;

function toDeskMessage(message: Message): DeskMessage {
  const embeds = message.embeds.map((embed) => ({
    title: embed.title?.slice(0, 256) ?? null,
    text: [embed.description, ...embed.fields.map((field) => `${field.name}: ${field.value}`)].filter(Boolean).join("\n").slice(0, 4_000),
  }));
  const panel = collectComponentText(message.components.map((component) => component.toJSON()));
  if (panel.length > 0) embeds.push({ title: null, text: panel.join("\n").slice(0, 4_000) });
  return {
    id: message.id,
    authorId: message.author.id,
    name: (message.member?.displayName ?? message.author.displayName ?? message.author.username).slice(0, 100),
    avatarUrl: message.author.displayAvatarURL({ extension: "png", size: 64 }),
    bot: message.author.bot,
    staff: !message.author.bot && hasStaffRole(message.member),
    at: message.createdAt.toISOString(),
    content: message.content.slice(0, 4_000),
    embeds: embeds.slice(0, 10),
    attachments: [...message.attachments.values()].slice(0, 10).map((file) => ({
      name: (file.name ?? "file").slice(0, 200),
      url: file.url,
      image: file.contentType?.startsWith("image/") ?? false,
    })),
  };
}

/** The messages for the dashboard, or undefined when they are too many or too large to send with the transcript. */
function deskMessages(messages: readonly Message[]): DeskMessage[] | undefined {
  if (messages.length === 0 || messages.length > MAX_DESK_MESSAGES) return undefined;
  const mapped = messages.map(toDeskMessage);
  return Buffer.byteLength(JSON.stringify(mapped), "utf8") <= MAX_DESK_BYTES ? mapped : undefined;
}

export { deskMessages, toDeskMessage, type DeskMessage };
