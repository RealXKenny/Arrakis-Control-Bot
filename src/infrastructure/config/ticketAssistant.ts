import { TICKET_CATEGORIES } from "../../modules/tickets/ticketCategories.js";

/**
 * The AI ticket helper answers a member first in their ticket and hands the ticket to staff
 * when it can't help, when the member asks for a person, or after a few answers. Off unless
 * `TICKET_ASSISTANT=true`. It reuses the chatbot's knowledge (FAQ, commands, taught answers),
 * its web lookups and, when `CHATBOT_AI` is on, its local AI model.
 */
interface TicketAssistantConfig {
  /** Most answers the helper gives in one ticket before it hands the ticket to staff. */
  maxReplies: number;
  /** Roles pinged when a ticket is handed to staff. Empty means every configured staff role. */
  staffRoleIds: readonly string[];
  /** Ticket category labels that go straight to staff without the helper. */
  staffOnlyCategories: readonly string[];
}

const DISCORD_ID = /^\d{17,20}$/;

function loadTicketAssistantConfig(env: NodeJS.ProcessEnv): TicketAssistantConfig | undefined {
  const flag = clean(env.TICKET_ASSISTANT).toLowerCase();
  if (!flag || ["false", "0", "no", "off"].includes(flag)) return undefined;
  if (!["true", "1", "yes", "on"].includes(flag)) throw new Error("TICKET_ASSISTANT must be true or false.");

  const maxRaw = clean(env.TICKET_ASSISTANT_MAX_REPLIES);
  const maxReplies = maxRaw ? Number(maxRaw) : 4;
  if (!Number.isInteger(maxReplies) || maxReplies < 1 || maxReplies > 20) throw new Error("TICKET_ASSISTANT_MAX_REPLIES must be a whole number from 1 to 20.");

  const staffRoleIds = list(env.TICKET_ASSISTANT_STAFF_ROLE_IDS);
  const badRole = staffRoleIds.find((id) => !DISCORD_ID.test(id));
  if (badRole) throw new Error(`TICKET_ASSISTANT_STAFF_ROLE_IDS has an invalid role ID: ${badRole.slice(0, 30)}`);

  const categoryValues = env.TICKET_ASSISTANT_SKIP_CATEGORIES === undefined ? ["player-report"] : list(env.TICKET_ASSISTANT_SKIP_CATEGORIES);
  const staffOnlyCategories = categoryValues.map((value) => {
    const category = TICKET_CATEGORIES.find((entry) => entry.value === value.toLowerCase());
    if (!category) throw new Error(`TICKET_ASSISTANT_SKIP_CATEGORIES has an unknown category "${value.slice(0, 40)}". Use: ${TICKET_CATEGORIES.map((entry) => entry.value).join(", ")}.`);
    return category.label;
  });

  return Object.freeze({ maxReplies, staffRoleIds: Object.freeze(staffRoleIds), staffOnlyCategories: Object.freeze([...new Set(staffOnlyCategories)]) });
}

function clean(value: string | undefined): string {
  return (value ?? "").replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}

function list(value: string | undefined): string[] {
  const text = clean(value);
  if (!text || text.toLowerCase() === "none") return [];
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

export { loadTicketAssistantConfig };
export type { TicketAssistantConfig };
