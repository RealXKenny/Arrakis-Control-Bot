/** Dashboard pages a chatbot answer can point to (#231). The first match wins, so narrower subjects come first. */
const PAGES: readonly [RegExp, string, string][] = [
  [/\b(market planner|craft(ing)? cost)\b/i, "/market/planner", "Market planner"],
  [/\b(market|sell order|price)s?\b/i, "/market", "Market"],
  [/\b(bank|trade|deposit|withdraw)s?\b/i, "/bank", "Bank"],
  [/\b(casino|blackjack|roulette|chips?)\b/i, "/casino", "Casino"],
  [/\b(achievement|reward)s?\b/i, "/achievements", "Achievements"],
  [/\b(leaderboard|solaris rank)s?\b/i, "/solaris", "Solaris leaderboard"],
  [/\b(map|hagga|deep desert)\b/i, "/map", "Map"],
  [/\blandsraad\b/i, "/landsraad", "Landsraad"],
  [/\b(guild)s?\b/i, "/guild", "Guild"],
  [/\b(event|calendar)s?\b/i, "/events", "Events"],
  [/\b(vehicle|ornithopter|sandbike|buggy)s?\b/i, "/vehicles", "Vehicles"],
  [/\b(base|blueprint)s?\b/i, "/bases", "Bases"],
];

/** A "more on the dashboard" line for the question, or null when no page fits or no dashboard is set. */
function dashboardLink(question: string, dashboardUrl: string | undefined): string | null {
  const base = dashboardUrl?.trim().replace(/\/+$/, "");
  if (!base || !/^https?:\/\//.test(base)) return null;
  const page = PAGES.find(([pattern]) => pattern.test(question));
  return page ? `-# More on the dashboard: [${page[2]}](<${base}${page[1]}>)` : null;
}

export { dashboardLink };
