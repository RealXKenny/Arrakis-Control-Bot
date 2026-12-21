import { createHash } from "node:crypto";

import { FUNCOM_SITE, type FuncomPatchNotesPost } from "../../../infrastructure/http/funcom/FuncomPatchNotesClient.js";
import { MESSAGE_LIMIT, splitMarkdown } from "../../community/guides/guideLibrary.js";

/** One Funcom patch notes article, ready for Discord. */
interface PatchNotes {
  postId: string;
  /** The thread's name, such as `1.5.20.0 Patch Notes`. */
  title: string;
  /** Live patch notes, or notes for the Public Test Client. */
  kind: "live" | "test-client";
  publishedAt: string;
  link: string | null;
  /** The full notes as Discord Markdown. */
  body: string;
  /** The article's section headings (such as `1.6.0.2 Hotfix`), to see what Funcom added later. */
  sections: readonly string[];
}

const TITLE_LIMIT = 100;
/** Tags that hold nothing to read in Discord (pictures, video, scripts, forms); everything inside them is left out. */
const SKIPPED = new Set(["script", "style", "iframe", "svg", "noscript", "video", "audio", "picture", "figure", "form", "button", "select", "textarea", "template", "object"]);
const BLOCKS = new Set(["p", "div", "section", "article", "header", "footer", "aside", "main", "blockquote", "pre", "table", "thead", "tbody", "tr", "hr", "details", "summary", "dl", "dt", "dd", "center"]);
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘",
  rdquo: "”", ldquo: "“", trade: "™", copy: "©", reg: "®", bull: "•", middot: "·", times: "×", deg: "°", rarr: "→", larr: "←",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code.startsWith("#")) {
      const value = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : entity;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
  });
}

/** Escapes characters Discord would read as formatting in text that came from the site. */
function escapeText(text: string): string {
  return text.replace(/([\\*_~`|])/g, "\\$1");
}

function stripHtmlTags(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(/<[^>]*>/g, "");
  } while (current !== previous);
  return current;
}

/** The thread name: the article's title without the game's name in front, within Discord's 100 characters. */
function patchNotesTitle(rawTitle: string): string {
  const title = decodeEntities(stripHtmlTags(rawTitle)).replace(/\s+/g, " ").trim();
  const short = title.replace(/^Dune:?\s*Awakening\s*[–—:-]\s*/i, "").trim() || title;
  return Array.from(short).length > TITLE_LIMIT ? `${Array.from(short).slice(0, TITLE_LIMIT - 1).join("")}…` : short;
}

interface Line {
  text: string;
  /** Lines of the same list are kept together; other blocks are separated by a blank line. */
  list: number | null;
}

/**
 * Turns the article's HTML into Discord Markdown: headings, paragraphs, (nested) lists, bold, italics and links to
 * other pages. Links to places on the same page lose their link, and pictures, embeds and scripts are left out.
 */
function htmlToMarkdown(html: string): { markdown: string; sections: string[] } {
  const lines: Line[] = [];
  const sections: string[] = [];
  const lists: { ordered: boolean; count: number }[] = [];
  const links: { href: string | null; start: number }[] = [];
  let current = "";
  let heading = 0;
  let inItem = false;
  let skipping: string | null = null;
  let skipDepth = 0;
  let pendingOpen = "";
  let listGroup = 0;

  const flush = () => {
    const text = current.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    current = "";
    pendingOpen = "";
    if (!text) return;
    if (heading) {
      const plain = text.replace(/\*\*/g, "").replace(/(?<!\\)\*/g, "").trim();
      if (!plain) return;
      sections.push(plain.replace(/\\([\\*_~`|])/g, "$1"));
      lines.push({ text: heading <= 2 ? `## ${plain}` : heading === 3 ? `### ${plain}` : `**${plain}**`, list: null });
      return;
    }
    if (inItem && lists.length) {
      const list = lists[lists.length - 1]!;
      const marker = list.ordered ? `${list.count}.` : "-";
      lines.push({ text: `${"  ".repeat(lists.length - 1)}${marker} ${text.replace(/\n/g, " ")}`, list: listGroup });
      inItem = false;
      return;
    }
    lines.push({ text, list: null });
  };

  const append = (text: string) => {
    if (!text) return;
    if (pendingOpen && /^\s/.test(text)) {
      // Keeps formatting markers next to the words, as Discord needs (`**Fixed**`, not `** Fixed**`).
      current = `${current.slice(0, current.length - pendingOpen.length)} ${pendingOpen}`;
      text = text.trimStart();
      if (!text) return;
    }
    pendingOpen = "";
    current += text;
  };

  const open = (marker: string) => {
    current += marker;
    pendingOpen = marker;
  };

  const close = (marker: string) => {
    if (pendingOpen === marker && current.endsWith(marker)) {
      // Nothing was written since the marker opened: drop it rather than leave `****` behind.
      current = current.slice(0, current.length - marker.length);
      pendingOpen = "";
      return;
    }
    const trailing = /\s+$/.exec(current)?.[0] ?? "";
    current = `${current.slice(0, current.length - trailing.length)}${marker}${trailing}`;
    pendingOpen = "";
  };

  const stripHtmlComments = (input: string): string => {
    let previous: string;
    let current = input;
    do {
      previous = current;
      current = current.replace(/<!--[\s\S]*?-->/g, "");
    } while (current !== previous);
    return current;
  };

  for (const token of stripHtmlComments(html).matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>|([^<]+)|(<)/g)) {
    const [, slash, rawName, attributes, text, stray] = token;
    if (text !== undefined || stray !== undefined) {
      if (skipping) continue;
      append(escapeText(decodeEntities(text ?? stray!).replace(/\s+/g, " ")));
      continue;
    }
    const name = rawName!.toLowerCase();
    const closing = slash === "/";
    const selfClosing = /\/\s*$/.test(attributes ?? "");
    if (skipping) {
      if (name === skipping) skipDepth += closing ? -1 : selfClosing ? 0 : 1;
      if (skipDepth === 0) skipping = null;
      continue;
    }
    if (SKIPPED.has(name)) {
      if (!closing && !selfClosing) {
        skipping = name;
        skipDepth = 1;
      }
      continue;
    }
    if (/^h[1-6]$/.test(name)) {
      flush();
      heading = closing ? 0 : Number(name[1]);
      continue;
    }
    switch (name) {
      case "br":
        append("\n");
        break;
      case "ul":
      case "ol":
        flush();
        if (closing) lists.pop();
        else {
          if (!lists.length) listGroup++;
          lists.push({ ordered: name === "ol", count: 0 });
        }
        break;
      case "li":
        flush();
        if (!closing && lists.length) {
          lists[lists.length - 1]!.count++;
          inItem = true;
        }
        break;
      case "strong":
      case "b":
        if (closing) close("**");
        else open("**");
        break;
      case "em":
      case "i":
        if (closing) close("*");
        else open("*");
        break;
      case "a":
        if (closing) {
          const link = links.pop();
          if (link?.href) {
            const label = current.slice(link.start).trim();
            if (label) current = `${current.slice(0, link.start)}[${label.replace(/[[\]]/g, "")}](<${link.href}>)`;
          }
        } else {
          links.push({ href: linkTarget(/\bhref\s*=\s*(["'])(.*?)\1/i.exec(attributes ?? "")?.[2]), start: current.length });
        }
        break;
      case "td":
      case "th":
        if (closing) append(" | ");
        break;
      case "img":
        break;
      default:
        if (BLOCKS.has(name)) flush();
    }
  }
  flush();

  let markdown = "";
  lines.forEach((line, index) => {
    const previous = lines[index - 1];
    markdown += index === 0 ? line.text : `${previous && line.list !== null && previous.list === line.list ? "\n" : "\n\n"}${line.text}`;
  });
  return { markdown: markdown.replace(/ \| $/gm, "").trim(), sections };
}

/** Where a link in the article goes: other pages only (https, same-page anchors lose their link). */
function linkTarget(href: string | undefined): string | null {
  if (!href) return null;
  const decoded = decodeEntities(href.trim());
  if (!decoded || decoded.startsWith("#")) return null;
  try {
    const url = new URL(decoded, `${FUNCOM_SITE}/`);
    if (url.protocol !== "https:" || /[\s<>]/.test(url.toString())) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function toPatchNotes(post: FuncomPatchNotesPost): PatchNotes {
  const title = patchNotesTitle(post.title);
  const { markdown, sections } = htmlToMarkdown(post.html);
  return {
    postId: post.id,
    title,
    kind: /public test client|\bPTC\b/i.test(title) ? "test-client" : "live",
    publishedAt: post.publishedAt,
    link: post.link,
    body: markdown,
    sections,
  };
}

/** The notes as Discord messages, each within Discord's limit, ending with when Funcom posted them and a link. */
function patchNotesMessages(notes: Pick<PatchNotes, "body" | "publishedAt" | "link">): string[] {
  const messages = splitMarkdown(notes.body || "Funcom posted these patch notes without any text.");
  const date = notes.publishedAt.slice(0, 10);
  const footer = `-# Patch notes by Funcom, posted ${date}${notes.link ? ` · [Read them on duneawakening.com](<${notes.link}>)` : ""}`;
  const last = messages[messages.length - 1]!;
  if (last.length + footer.length + 2 <= MESSAGE_LIMIT) messages[messages.length - 1] = `${last}\n\n${footer}`;
  else messages.push(footer);
  return messages;
}

/** Changes whenever anything Discord shows for the notes changes. */
function patchNotesHash(notes: PatchNotes): string {
  return createHash("sha256").update(JSON.stringify([notes.title, notes.kind, patchNotesMessages(notes)])).digest("hex").slice(0, 32);
}

export { decodeEntities, htmlToMarkdown, patchNotesHash, patchNotesMessages, patchNotesTitle, toPatchNotes };
export type { PatchNotes };

/** Forum tags for what kind of update an article is, picked from its title, so members can filter the threads. */
const TOPIC_TAGS = ["Hotfix", "Update", "Chapter"] as const;
type TopicTag = typeof TOPIC_TAGS[number];

/**
 * The topic tags for a title: Hotfix for hotfixes, Chapter for a new chapter, Update for any other update or patch
 * notes. A title can carry Chapter with either of the others ("Chapter 3 Update").
 */
function topicTags(title: string): TopicTag[] {
  const tags: TopicTag[] = [];
  const hotfix = /\bhot\s?-?fix(es)?\b/i.test(title);
  if (hotfix) tags.push("Hotfix");
  else if (/\bupdate\b|\bpatch(?:\s+notes)?\b|\bexpansion\b/i.test(title)) tags.push("Update");
  if (/\bchapter\b/i.test(title)) tags.push("Chapter");
  return tags;
}

export { TOPIC_TAGS, topicTags };
export type { TopicTag };
