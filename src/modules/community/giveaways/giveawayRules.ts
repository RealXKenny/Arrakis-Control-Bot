/**
 * Giveaway entry rules (#89, March 2027 roadmap). Staff can require entrants to have a linked game character, a minimum
 * leveling level and/or a role. The rules are checked when a member presses Enter (leaving is always allowed), and a
 * member who does not qualify is told exactly which rule they miss.
 *
 * Pure and Discord-free so it can be tested on its own: the button handler gathers the facts (fresh Discord roles, the
 * leveling profile, the Console link) and this module decides.
 */

interface GiveawayRules {
  /** Entrants must have linked a game character through the player link panel. */
  requireLinked: boolean;
  /** Lowest leveling level that may enter (1 to 500), or null for no minimum. */
  minLevel: number | null;
  /** Discord role an entrant must hold, or null. */
  roleId: string | null;
}

/** What the handler learned about the member. `null` means the source could not be read right now. */
interface EntrantFacts {
  linked: boolean | null;
  level: number | null;
  roleIds: readonly string[];
}

const NO_RULES: GiveawayRules = { requireLinked: false, minLevel: null, roleId: null };

const hasRules = (rules: GiveawayRules): boolean => rules.requireLinked || rules.minLevel !== null || rules.roleId !== null;

/**
 * Why the member may not enter, or null when they qualify. Every failing rule is listed (not just the first), so the
 * member can fix everything at once. A source that could not be read refuses rather than letting the member in.
 *
 * Each rule is its own fixed line so the bot's phrase book (which translates line by line, by template) can translate
 * every one of them; a sentence joined at runtime ("…, … and …") would stay English in every other language.
 */
function entryRefusal(rules: GiveawayRules, facts: EntrantFacts): string | null {
  const missing: string[] = [];
  if (rules.roleId && !facts.roleIds.includes(rules.roleId)) missing.push(`- You need the <@&${rules.roleId}> role.`);
  if (rules.minLevel !== null) {
    if (facts.level === null) return "I can't check your level right now. Try again in a minute.";
    if (facts.level < rules.minLevel) missing.push(`- You need to be level ${rules.minLevel} or higher; you're level ${facts.level}. Chat and join voice to level up.`);
  }
  if (rules.requireLinked) {
    if (facts.linked === null) return "I can't check your linked character right now. Try again in a minute.";
    if (!facts.linked) missing.push("- You need to link your game character with the player link panel.");
  }
  if (!missing.length) return null;
  return ["You can't enter this giveaway yet:", ...missing].join("\n");
}

/** One line for the giveaway post, such as "Linked character · Level 10+ · @Veterans", or null without rules. */
function describeRules(rules: GiveawayRules): string | null {
  if (!hasRules(rules)) return null;
  return [rules.requireLinked ? "Linked character" : null, rules.minLevel !== null ? `Level ${rules.minLevel}+` : null, rules.roleId ? `<@&${rules.roleId}>` : null]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

export { NO_RULES, describeRules, entryRefusal, hasRules };
export type { EntrantFacts, GiveawayRules };
