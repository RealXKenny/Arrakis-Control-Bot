import type { FuncomPatchNotesPost } from "../../../infrastructure/http/funcom/FuncomPatchNotesClient.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { toPatchNotes } from "../../updates/patch-notes/patchNotesFormat.js";
import type { KnowledgeEntry } from "./chatbotKnowledge.js";

const ANSWER_LIMIT = 700;

/** Chatbot answers about Funcom's recent patch notes (#201), newest first: a short extract and the article's link. */
function patchNotesEntries(posts: readonly FuncomPatchNotesPost[]): KnowledgeEntry[] {
  return posts.map((post, index) => {
    const notes = toPatchNotes(post);
    return {
      id: `patch-notes:${notes.postId}`,
      source: "game",
      title: index === 0 ? `Latest patch notes: ${notes.title}` : `Patch notes: ${notes.title}`,
      answer: `**${notes.title}** (<t:${Math.floor(Date.parse(notes.publishedAt) / 1000)}:D>)\n${truncateDiscordText(notes.body, ANSWER_LIMIT)}`,
      keywords: index === 0 ? "latest newest patch notes update hotfix changes changed new" : "patch notes update hotfix changes",
      ...(notes.link ? { link: notes.link } : {}),
    };
  });
}

export { patchNotesEntries };
